import { test } from "node:test";
import assert from "node:assert/strict";
import { weight, computeStatus } from "../src/decay.js";

const MIN = 60_000;
const HL = 10 * MIN;
const now = 1_700_000_000_000;

test("weight is 1 when fresh and 0.5 after one half-life", () => {
  assert.equal(weight(0, HL), 1);
  assert.equal(weight(HL, HL), 0.5);
  assert.equal(weight(2 * HL, HL), 0.25);
});

test("future timestamps (clock skew) are clamped to weight 1", () => {
  assert.equal(weight(-5 * MIN, HL), 1);
});

test("no reports -> unknown", () => {
  const s = computeStatus([], now, HL);
  assert.equal(s.state, "unknown");
  assert.equal(s.level, null);
  assert.equal(s.confidence, 0);
});

test("fresh report counts more than an old one", () => {
  // weights 0.5 and 1 -> (5*0.5 + 1*1) / 1.5 = 2.33
  const s = computeStatus(
    [
      { value: 5, ts: now - HL },
      { value: 1, ts: now },
    ],
    now,
    HL
  );
  assert.equal(s.level, 2.33);
  assert.equal(s.state, "live");
});

test("a lone old report keeps its level but becomes stale", () => {
  const s = computeStatus([{ value: 4, ts: now - 3 * HL }], now, HL);
  assert.equal(s.level, 4);
  assert.equal(s.state, "stale");
  assert.ok(s.confidence < 0.15);
});

test("confidence saturates at 1 with many fresh reports", () => {
  const reports = Array.from({ length: 10 }, () => ({ value: 3, ts: now }));
  assert.equal(computeStatus(reports, now, HL).confidence, 1);
});

test("lastReportAt is the newest report timestamp", () => {
  const s = computeStatus(
    [
      { value: 2, ts: now - 5 * MIN },
      { value: 4, ts: now - 1 * MIN },
    ],
    now,
    HL
  );
  assert.equal(s.lastReportAt, now - 1 * MIN);
  assert.equal(computeStatus([], now, HL).lastReportAt, null);
});
