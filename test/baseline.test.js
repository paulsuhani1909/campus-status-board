import { test } from "node:test";
import assert from "node:assert/strict";
import { slotKey, dayKey, updateBaseline, serialize, parseEntry, compareToBaseline } from "../src/baseline.js";

// Friday 2026-12-11 04:45 UTC = 10:15 in Kolkata (UTC+5:30)
const fri = Date.UTC(2026, 11, 11, 4, 45);
const sat = Date.UTC(2026, 11, 12, 4, 45);

test("slotKey pools weekdays, separates weekends, and respects the timezone", () => {
  assert.equal(slotKey(fri, "Asia/Kolkata"), "wd:10");
  assert.equal(slotKey(fri, "UTC"), "wd:04");
  assert.equal(slotKey(sat, "Asia/Kolkata"), "we:10");
  assert.equal(slotKey(Date.UTC(2026, 11, 14, 4, 45), "UTC"), "wd:04"); // Monday: same slot as Friday
});

test("a weekend in one timezone can still be a weekday in another", () => {
  const sunNightUtc = Date.UTC(2026, 11, 13, 20, 0); // Sun 20:00 UTC = Mon 01:30 Kolkata
  assert.equal(slotKey(sunNightUtc, "UTC"), "we:20");
  assert.equal(slotKey(sunNightUtc, "Asia/Kolkata"), "wd:01");
});

test("dayKey is the local calendar date", () => {
  assert.equal(dayKey(Date.UTC(2026, 11, 11, 22, 0), "UTC"), "2026-12-11");
  assert.equal(dayKey(Date.UTC(2026, 11, 11, 22, 0), "Asia/Kolkata"), "2026-12-12");
});

test("updateBaseline averages samples and counts distinct days once", () => {
  let e = null;
  for (const lvl of [2, 4]) e = updateBaseline(e, lvl, "2026-12-10", 1); // no forgetting
  assert.equal(e.sum / e.n, 3);
  assert.equal(e.days, 1);
  e = updateBaseline(e, 3, "2026-12-11", 1);
  assert.equal(e.days, 2);
});

test("forgetting makes old samples fade", () => {
  let e = null;
  for (let i = 0; i < 50; i++) e = updateBaseline(e, 1, "d1", 0.9);
  for (let i = 0; i < 50; i++) e = updateBaseline(e, 5, "d2", 0.9);
  assert.ok(e.sum / e.n > 4.5, `recent data should dominate, got ${e.sum / e.n}`);
});

test("entries survive a round trip through their string form", () => {
  const e = { sum: 12.5, n: 5, days: 3, lastDay: "2026-12-11" };
  assert.deepEqual(parseEntry(serialize(e)), e);
  assert.equal(parseEntry(undefined), null);
});

test("no verdict until the slot has enough samples AND enough different days", () => {
  const ok = { sum: 200, n: 100, days: 3, lastDay: "x" }; // mean 2
  assert.equal(compareToBaseline(4, { ...ok, days: 2 }), null);
  assert.equal(compareToBaseline(4, { ...ok, n: 10, sum: 20 }), null);
  assert.equal(compareToBaseline(null, ok), null);
  assert.equal(compareToBaseline(4, null), null);
});

test("busier / quieter / typical around a mean of 2", () => {
  const e = { sum: 200, n: 100, days: 5, lastDay: "x" };
  assert.deepEqual(compareToBaseline(3.5, e), { level: 2, vs: "busier" });
  assert.deepEqual(compareToBaseline(2.7, e), { level: 2, vs: "typical" });
  assert.deepEqual(compareToBaseline(1.3, e), { level: 2, vs: "typical" });
  assert.deepEqual(compareToBaseline(1.1, e), { level: 2, vs: "quieter" });
  assert.deepEqual(compareToBaseline(5, { ...e, sum: 400 }).vs, "busier");
  assert.equal(compareToBaseline(1, { ...e, sum: 400 }).vs, "quieter");
});
