import { test } from "node:test";
import assert from "node:assert/strict";
import { validatePlace, DEFAULT_PLACES } from "../src/places.js";

const good = { id: "gym", name: "Campus Gym", type: "canteen", group: "eat", halfLifeMin: 15, capacity: null };

test("a well-formed place is accepted and normalised", () => {
  const r = validatePlace({ ...good, id: " gym ", name: "  Campus Gym " });
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, good);
});

test("capacity is optional and defaults to null (crowd levels)", () => {
  const { capacity, ...rest } = good;
  assert.equal(validatePlace(rest).value.capacity, null);
  assert.equal(validatePlace({ ...good, capacity: 12 }).value.capacity, 12);
});

test("every default place passes validation", () => {
  for (const p of DEFAULT_PLACES) assert.equal(validatePlace({ capacity: null, ...p }).ok, true, p.id);
});

test("each bad field is reported on its own", () => {
  const bad = (patch) => validatePlace({ ...good, ...patch }).errors;
  assert.ok(bad({ id: "A" }).id);
  assert.ok(bad({ id: "has space" }).id);
  assert.ok(bad({ id: "x".repeat(40) }).id);
  assert.ok(bad({ name: "   " }).name);
  assert.ok(bad({ type: "gym" }).type);
  assert.ok(bad({ group: "play" }).group);
  assert.ok(bad({ halfLifeMin: 0 }).halfLifeMin);
  assert.ok(bad({ halfLifeMin: 2.5 }).halfLifeMin);
  assert.ok(bad({ halfLifeMin: "10" }).halfLifeMin);
  assert.ok(bad({ capacity: 0 }).capacity);
  assert.ok(bad({ capacity: 51 }).capacity);
  assert.equal(validatePlace(null).ok, false);
});
