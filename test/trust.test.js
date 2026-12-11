import { test } from "node:test";
import assert from "node:assert/strict";
import { weightedMedian, outlierFactor, dampOutliers, settleReport, nextReputation } from "../src/trust.js";
import { computeStatus } from "../src/decay.js";

const MIN = 60_000;
const HL = 10 * MIN;
const now = 1_700_000_000_000;
const fresh = (value, extra = {}) => ({ value, ts: now, ...extra });

test("weightedMedian respects weights", () => {
  assert.equal(weightedMedian([{ value: 1, weight: 1 }, { value: 5, weight: 1 }, { value: 3, weight: 1 }]), 3);
  assert.equal(weightedMedian([{ value: 1, weight: 1 }, { value: 5, weight: 10 }]), 5);
  assert.equal(weightedMedian([]), null);
});

test("outlierFactor: no penalty within tolerance, then falls off with a floor", () => {
  assert.equal(outlierFactor(0), 1);
  assert.equal(outlierFactor(1), 1);
  assert.equal(outlierFactor(2), 0.5);
  assert.equal(outlierFactor(100), 0.2);
});

test("a lone troll barely moves a well-reported place", () => {
  const honest = [2, 2, 2, 2].map((v) => fresh(v));
  const withTroll = computeStatus([...honest, fresh(5)], now, HL);
  const undamped = computeStatus([...honest, fresh(5)], now, HL, { damping: { minNeighbours: 99 } });
  assert.equal(undamped.level, 2.6); // plain average would be fooled
  assert.ok(withTroll.level < 2.3, `expected < 2.3, got ${withTroll.level}`);
  assert.equal(withTroll.outliers, 1);
});

test("with too few neighbours there is no consensus, so nothing is damped", () => {
  const s = computeStatus([fresh(2), fresh(5)], now, HL);
  assert.equal(s.outliers, 0);
  assert.equal(s.level, 3.5);
});

test("a genuine shift wins once enough people report it", () => {
  // consensus was 2, but the last three reports (fresh) all say 5 while old ones have decayed
  const old = [2, 2, 2].map((v) => ({ value: v, ts: now - 30 * MIN }));
  const recent = [5, 5, 5].map((v) => fresh(v));
  const s = computeStatus([...old, ...recent], now, HL);
  assert.ok(s.level > 4.5, `expected > 4.5, got ${s.level}`);
});

test("reputation scales a report's weight", () => {
  const s = computeStatus([fresh(1, { rep: 2 }), fresh(5, { rep: 0.5 })], now, HL);
  // weights 2 and 0.5 -> (1*2 + 5*0.5) / 2.5 = 1.8
  assert.equal(s.level, 1.8);
});

test("settleReport needs enough other reporters near the same time", () => {
  const r = { value: 2, userId: "a", ts: now };
  assert.equal(settleReport(r, [{ value: 2, userId: "b", ts: now }]).settled, false);
  const others = [2, 3].map((v, i) => ({ value: v, userId: `o${i}`, ts: now + i * MIN }));
  assert.deepEqual(settleReport(r, others), { settled: true, agreed: true });
});

test("settleReport ignores your own reports and far-away times", () => {
  const r = { value: 2, userId: "a", ts: now };
  const all = [
    { value: 2, userId: "a", ts: now },
    { value: 2, userId: "b", ts: now + 40 * MIN },
    { value: 2, userId: "c", ts: now + 50 * MIN },
  ];
  assert.equal(settleReport(r, all).settled, false);
});

test("settleReport marks a contradicting report as not agreed", () => {
  const r = { value: 5, userId: "troll", ts: now };
  const others = [2, 2, 3].map((v, i) => ({ value: v, userId: `o${i}`, ts: now }));
  assert.deepEqual(settleReport(r, others), { settled: true, agreed: false });
});

test("reputation moves slowly up, quickly down, and stays within bounds", () => {
  assert.equal(nextReputation(1, true), 1.05);
  assert.equal(nextReputation(1, false), 0.9);
  assert.equal(nextReputation(2, true), 2);
  assert.equal(nextReputation(0.3, false), 0.3);
});

test("dampOutliers keeps input order", () => {
  const base = [2, 2, 2, 5].map((value) => ({ value, weight: 1, ts: now }));
  const { weights } = dampOutliers(base);
  assert.deepEqual(weights.slice(0, 3), [1, 1, 1]);
  assert.ok(weights[3] < 0.5);
});

test("old reports on a trending place are discounted by decay, not flagged as outliers", () => {
  // the place was quiet 40+ minutes ago and is busy now: old reports must not count as "odd"
  const old = [1, 1, 2].map((v) => ({ value: v, ts: now - 40 * MIN }));
  const recent = [4, 4, 5, 4].map((v) => fresh(v));
  const s = computeStatus([...old, ...recent], now, HL);
  assert.equal(s.outliers, 0);
  assert.ok(s.level > 4, `expected > 4, got ${s.level}`);
});

test("a surge is not flagged: old reports agree with their neighbours, new ones with theirs", () => {
  const before = [1, 2, 1].map((v) => ({ value: v, ts: now - 15 * MIN }));
  const surge = [4, 5, 4, 5].map((v) => fresh(v));
  const s = computeStatus([...before, ...surge], now, HL);
  assert.equal(s.outliers, 0);
});

test("a troll in the middle of a surge is still caught by the people around them", () => {
  const surge = [4, 5, 4, 5].map((v) => fresh(v));
  const s = computeStatus([...surge, fresh(1)], now, HL);
  assert.equal(s.outliers, 1);
});
