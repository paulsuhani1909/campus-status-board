import { randomUUID } from "node:crypto";
import { computeStatus } from "./decay.js";
import { REP_DEFAULT, nextReputation, settleReport } from "./trust.js";
import { freeEstimate, isCount } from "./places.js";
import { compareToBaseline, dayKey, parseEntry, serialize, slotKey, updateBaseline } from "./baseline.js";

const MIN = 60_000;
const PRUNE_HALF_LIVES = 6; // after 6 half-lives a report weighs ~1.5%, so drop it
const HISTORY_WINDOW_MS = 120 * MIN; // keep 2 hours of snapshots for the sparkline
const PENDING_GIVE_UP_MS = 45 * MIN; // stop waiting for evidence to judge a report
const TREND_DELTA = 0.5;

const REP_KEY = "reputation"; // hash: userId -> reputation
const reportsKey = (placeId) => `reports:${placeId}`;
const pendingKey = (placeId) => `pending:${placeId}`;
const historyKey = (placeId) => `history:${placeId}`;
const baselineKey = (placeId) => `baseline:${placeId}`; // hash: slot -> "sum:n:days:lastDay"
const limitKey = (userId, placeId) => `ratelimit:${userId}:${placeId}`;

// member format: `level:userId:uuid` (uuid keeps members unique); score = timestamp
const parse = (member, score) => {
  const [level, userId] = member.split(":");
  return { value: Number(level), userId, ts: score };
};

export function createStore(redis, { timeZone = "UTC" } = {}) {
  // ---- writes ------------------------------------------------------------------------------

  /** Claim the user's one-report-per-cooldown slot. */
  async function claimSlot(placeId, userId, cooldownSec) {
    const ok = await redis.set(limitKey(userId, placeId), "1", { NX: true, EX: cooldownSec });
    if (ok) return { ok: true };
    const ttl = await redis.ttl(limitKey(userId, placeId));
    return { ok: false, retryAfterSec: Math.max(ttl, 1) };
  }

  const releaseSlot = (placeId, userId) => redis.del(limitKey(userId, placeId));

  /** Store a report (level is already the internal 1-5 value) and queue it for reputation judging. */
  async function insertReport(placeId, userId, level, ts = Date.now()) {
    const member = `${level}:${userId}:${randomUUID()}`;
    await redis.zAdd(reportsKey(placeId), { score: ts, value: member });
    await redis.zAdd(pendingKey(placeId), { score: ts, value: member });
  }

  async function addReport(placeId, userId, level, cooldownSec, ts = Date.now()) {
    const slot = await claimSlot(placeId, userId, cooldownSec);
    if (!slot.ok) return { accepted: false, retryAfterSec: slot.retryAfterSec };
    await insertReport(placeId, userId, level, ts);
    return { accepted: true };
  }

  // ---- reputation --------------------------------------------------------------------------

  async function getReputation(userId) {
    const v = await redis.hGet(REP_KEY, userId);
    return v == null ? REP_DEFAULT : Number(v);
  }

  async function setReputation(userId, rep) {
    await redis.hSet(REP_KEY, userId, String(rep));
  }

  async function loadReps(userIds) {
    const map = new Map();
    if (userIds.length === 0) return map;
    const values = await redis.hmGet(REP_KEY, userIds);
    userIds.forEach((id, i) => map.set(id, values[i] == null ? REP_DEFAULT : Number(values[i])));
    return map;
  }

  /**
   * Judge reports that have aged past `settleAfterMs` against what other people said around
   * the same time, and nudge their authors' reputation. Run by one instance (the tick leader).
   */
  async function settlePending(place, now = Date.now(), settleAfterMs = 5 * MIN) {
    const pKey = pendingKey(place.id);
    const due = await redis.zRangeByScoreWithScores(pKey, "-inf", now - settleAfterMs);
    if (due.length === 0) return { settled: 0 };

    const horizon = now - place.halfLifeMin * MIN * PRUNE_HALF_LIVES;
    const rows = await redis.zRangeByScoreWithScores(reportsKey(place.id), horizon, now);
    const all = rows.map((r) => parse(r.value, r.score));

    let settled = 0;
    for (const item of due) {
      const report = parse(item.value, item.score);
      const result = settleReport(report, all);
      if (result.settled) {
        const current = await getReputation(report.userId);
        await setReputation(report.userId, nextReputation(current, result.agreed));
        await redis.zRem(pKey, item.value);
        settled++;
      } else if (now - item.score > PENDING_GIVE_UP_MS) {
        await redis.zRem(pKey, item.value); // never got enough evidence; leave reputation alone
      }
    }
    return { settled };
  }

  // ---- reads -------------------------------------------------------------------------------

  /** Compare the current level with ~10-25 minutes ago, using saved snapshots. */
  async function getTrend(placeId, level, now) {
    if (level == null) return null;
    const rows = await redis.zRangeByScore(historyKey(placeId), now - 25 * MIN, now - 10 * MIN);
    if (rows.length === 0) return null;
    const levels = rows.map((m) => Number(m.split(":")[1]));
    const before = levels.reduce((a, b) => a + b, 0) / levels.length;
    const delta = level - before;
    return delta > TREND_DELTA ? "up" : delta < -TREND_DELTA ? "down" : "steady";
  }

  /** Derive the current status from recent reports. Nothing is stored. */
  async function getStatus(place, now = Date.now()) {
    const halfLifeMs = place.halfLifeMin * MIN;
    const horizon = now - halfLifeMs * PRUNE_HALF_LIVES;
    const key = reportsKey(place.id);

    const rows = await redis.zRangeByScoreWithScores(key, horizon, now);
    const parsed = rows.map((r) => parse(r.value, r.score));
    const reps = await loadReps([...new Set(parsed.map((p) => p.userId))]);
    const reports = parsed.map((p) => ({ ...p, rep: reps.get(p.userId) ?? REP_DEFAULT }));

    // opportunistic cleanup of reports too old to matter
    await redis.zRemRangeByScore(key, "-inf", `(${horizon}`);

    const status = { placeId: place.id, ...computeStatus(reports, now, halfLifeMs), updatedAt: now };
    if (isCount(place) && status.level != null) status.freeEstimate = freeEstimate(place, status.level);
    status.trend = status.state === "live" ? await getTrend(place.id, status.level, now) : null;
    status.baseline =
      status.state === "live"
        ? compareToBaseline(status.level, await getBaselineEntry(place.id, now))
        : null;
    return status;
  }

  // ---- "typical for this time" baselines ---------------------------------------------------

  async function getBaselineEntry(placeId, now) {
    return parseEntry(await redis.hGet(baselineKey(placeId), slotKey(now, timeZone)));
  }

  /** Fold a live level into its (weekday|weekend, hour) slot. Only the tick leader writes. */
  async function recordBaseline(status, now = Date.now()) {
    if (status.level === null || status.state !== "live") return;
    const prev = await getBaselineEntry(status.placeId, now);
    const next = updateBaseline(prev, status.level, dayKey(now, timeZone));
    await redis.hSet(baselineKey(status.placeId), slotKey(now, timeZone), serialize(next));
  }

  // ---- sparkline history -------------------------------------------------------------------

  /** Called by the tick: remember the derived level so the UI can draw a sparkline. */
  async function saveSnapshot(status, now = Date.now()) {
    if (status.level === null || status.state !== "live") return; // only plot trustworthy data
    const key = historyKey(status.placeId);
    await redis.zAdd(key, { score: now, value: `${now}:${status.level}:${status.confidence}` });
    await redis.zRemRangeByScore(key, "-inf", `(${now - HISTORY_WINDOW_MS}`);
  }

  async function getHistory(placeId, now = Date.now()) {
    const rows = await redis.zRangeByScore(historyKey(placeId), now - HISTORY_WINDOW_MS, now);
    return rows.map((m) => {
      const [ts, level, confidence] = m.split(":").map(Number);
      return { ts, level, confidence };
    });
  }

  return {
    claimSlot,
    releaseSlot,
    insertReport,
    addReport,
    getReputation,
    setReputation,
    settlePending,
    getTrend,
    getStatus,
    saveSnapshot,
    getHistory,
    recordBaseline,
    getBaselineEntry,
  };
}
