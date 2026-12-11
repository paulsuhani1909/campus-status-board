import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "redis";
import { io as connect } from "socket.io-client";
import { createApp, signToken, verifyToken } from "../src/app.js";
import { config as base } from "../src/config.js";
import { placeById } from "../src/places.js";

// Integration tests need a real Redis. They use DB 15 and skip when Redis isn't reachable.
const REDIS_URL = process.env.TEST_REDIS_URL ?? "redis://localhost:6379/15";

async function redisUp() {
  const c = createClient({ url: REDIS_URL, socket: { reconnectStrategy: false, connectTimeout: 1000 } });
  c.on("error", () => {});
  try {
    await c.connect();
    await c.quit();
    return true;
  } catch {
    return false;
  }
}
const up = await redisUp();
const MIN = 60_000;

describe("tokens", () => {
  test("signed tokens verify, tampered ones don't", () => {
    const t = signToken("u_abc", "s3cret");
    assert.equal(verifyToken(t, "s3cret"), "u_abc");
    assert.equal(verifyToken(t, "other-secret"), null);
    assert.equal(verifyToken(t.replace("u_abc", "u_abd"), "s3cret"), null);
    assert.equal(verifyToken("garbage", "s3cret"), null);
  });
});

describe("API + realtime (needs Redis)", { skip: !up && "Redis not reachable" }, () => {
  let srv, port, url;
  const cfg = {
    ...base,
    redisUrl: REDIS_URL,
    sessionSecret: "test-secret",
    timeZone: "UTC",
    reportCooldownSec: 120,
    ipReportsPerWindow: 1000,
    sessionsPerIpPerHour: 1000,
    tickIntervalMs: 3_600_000,
  };

  async function api(path, { method = "GET", token, body } = {}) {
    const res = await fetch(url + path, {
      method,
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, headers: res.headers, json: await res.json() };
  }
  const newToken = async () => (await api("/api/session", { method: "POST" })).json.token;

  before(async () => {
    srv = await createApp(cfg);
    await srv.redis.flushDb();
    port = await srv.start(0);
    url = `http://127.0.0.1:${port}`;
  });
  after(async () => {
    await srv.redis.flushDb();
    await srv.close();
  });

  test("health check", async () => {
    const r = await api("/healthz");
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
  });

  test("reports need a valid session", async () => {
    assert.equal((await api("/api/places/canteen/reports", { method: "POST", body: { value: 3 } })).status, 401);
    const t = await newToken();
    const bad = await api("/api/places/canteen/reports", { method: "POST", token: t + "x", body: { value: 3 } });
    assert.equal(bad.status, 401);
  });

  test("a valid report is accepted, then the cooldown applies", async () => {
    const t = await newToken();
    const ok = await api("/api/places/canteen/reports", { method: "POST", token: t, body: { value: 4 } });
    assert.equal(ok.status, 201);
    assert.equal(ok.json.status.level, 4);
    assert.equal(ok.json.cooldownSec, 120);

    const again = await api("/api/places/canteen/reports", { method: "POST", token: t, body: { value: 4 } });
    assert.equal(again.status, 429);
    assert.ok(Number(again.headers.get("retry-after")) > 0);
  });

  test("validation: level places take 1-5, machine places take 0..capacity", async () => {
    const t = await newToken();
    const post = (id, value) => api(`/api/places/${id}/reports`, { method: "POST", token: t, body: { value } });
    assert.equal((await post("library-1", 9)).status, 400);
    assert.equal((await post("library-1", 2.5)).status, 400);
    assert.equal((await post("laundry-a", 9)).status, 400);
    assert.equal((await post("laundry-a", -1)).status, 400);
    assert.equal((await post("nope", 3)).status, 404);
  });

  test("machine places convert free-machine counts to levels", async () => {
    const t = await newToken();
    const r = await api("/api/places/laundry-a/reports", { method: "POST", token: t, body: { value: 8 } });
    assert.equal(r.status, 201);
    assert.equal(r.json.status.level, 1); // all 8 free = calmest
    assert.equal(r.json.status.freeEstimate, 8);
  });

  test("websocket clients get a snapshot, then live updates", async () => {
    const events = [];
    const sock = connect(url, { transports: ["websocket"] });
    sock.on("status", (s) => events.push(s));
    await new Promise((r) => sock.on("connect", r));
    sock.emit("subscribe", ["library-1"]);
    await waitFor(() => events.length >= 1);
    assert.equal(events[0].level, null);

    const t = await newToken();
    await api("/api/places/library-1/reports", { method: "POST", token: t, body: { value: 3 } });
    await waitFor(() => events.length >= 2);
    assert.equal(events.at(-1).level, 3);
    sock.close();
  });

  test("trust layer: a troll is damped now and loses reputation later", async () => {
    const place = placeById.get("library-2");
    const { store } = srv;
    const t0 = Date.now() - 20 * MIN;
    for (const u of ["h1", "h2", "h3", "h4"]) await store.insertReport(place.id, u, 2, t0);
    await store.insertReport(place.id, "troll", 5, t0);

    // live status right now (reports are 20 min old, library half-life is 25 min)
    const status = await store.getStatus(place);
    assert.equal(status.outliers, 1);
    assert.ok(status.level < 2.4, `expected < 2.4, got ${status.level}`);

    // judge them: honest reporters gain reputation, the troll loses it
    const { settled } = await store.settlePending(place, Date.now(), 5 * MIN);
    assert.equal(settled, 5);
    assert.ok((await store.getReputation("h1")) > 1);
    assert.ok((await store.getReputation("troll")) < 1);
  });

  test("trend compares the current level with ~15 minutes ago", async () => {
    const { store } = srv;
    const now = Date.now();
    await store.saveSnapshot({ placeId: "canteen", level: 2, confidence: 1, state: "live" }, now - 15 * MIN);
    assert.equal(await store.getTrend("canteen", 4, now), "up");
    assert.equal(await store.getTrend("canteen", 2.2, now), "steady");
    assert.equal(await store.getTrend("canteen", 1, now), "down");
    assert.equal(await store.getTrend("library-1", 3, now), null);
  });

  test("tick records history only for live places", async () => {
    await srv.runTick({ force: true });
    const live = await api("/api/places/canteen/history");
    assert.ok(live.json.length >= 1);
    const empty = await api("/api/places/laundry-b/history");
    assert.equal(empty.json.length, 0);
  });

  test("baseline: today is compared with what is typical for this hour", async () => {
    const { store } = srv;
    const DAY = 24 * 60 * MIN;
    const now = Date.now();
    // Four earlier weeks, same weekday and hour (so the same slot), always a calm level 2.
    for (let k = 1; k <= 4; k++) {
      for (let i = 0; i < 20; i++) {
        await store.recordBaseline({ placeId: "laundry-b", level: 2, state: "live" }, now - k * 7 * DAY + i * 1000);
      }
    }
    // Right now it is busy.
    for (const u of ["b1", "b2", "b3", "b4"]) await store.insertReport("laundry-b", u, 4, now);
    const status = await store.getStatus(placeById.get("laundry-b"), now);
    assert.equal(status.level, 4);
    assert.equal(status.baseline.vs, "busier");
    assert.ok(Math.abs(status.baseline.level - 2) < 0.01);
    // ...but a place with no history of its own says nothing
    assert.equal((await store.getStatus(placeById.get("canteen"))).baseline, null);
  });
});

describe("network limits (needs Redis)", { skip: !up && "Redis not reachable" }, () => {
  test("IP cap rejects ballot-stuffing with fresh sessions and frees the user's slot", async () => {
    const srv = await createApp({ ...base, redisUrl: REDIS_URL, sessionSecret: "k", ipReportsPerWindow: 2, tickIntervalMs: 3_600_000 });
    await srv.redis.flushDb();
    const port = await srv.start(0);
    const post = async (userId) =>
      fetch(`http://127.0.0.1:${port}/api/places/canteen/reports`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${signToken(userId, "k")}` },
        body: JSON.stringify({ value: 5 }),
      });
    assert.equal((await post("u_one")).status, 201);
    assert.equal((await post("u_two")).status, 201);
    assert.equal((await post("u_three")).status, 429);
    assert.equal(await srv.redis.exists("ratelimit:u_three:canteen"), 0);
    await srv.redis.flushDb();
    await srv.close();
  });
});

async function waitFor(cond, ms = 3000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("timed out waiting for condition");
    await new Promise((r) => setTimeout(r, 25));
  }
}
