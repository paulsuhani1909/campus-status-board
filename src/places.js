// Place definitions and the pure helpers around them. The live list of places is stored in Redis
// (see placesRepo.js); DEFAULT_PLACES is only what a brand-new deployment starts with.
//
// Two kinds of places:
//  - level places:  users report a crowd level 1 (empty) ... 5 (packed)
//  - count places:  `capacity` is set; users report how many machines are FREE (0..capacity)
//
// Internally everything is converted to a 1-5 "level" so decay, outlier damping, reputation and
// baselines work the same way for every place.

export const TYPES = ["canteen", "library", "laundry"];
export const GROUPS = ["eat", "study", "laundry"];

export const DEFAULT_PLACES = [
  { id: "canteen",   name: "Main Canteen",    type: "canteen", group: "eat",     halfLifeMin: 10 },
  { id: "library-1", name: "Library Floor 1", type: "library", group: "study",   halfLifeMin: 25 },
  { id: "library-2", name: "Library Floor 2", type: "library", group: "study",   halfLifeMin: 25 },
  { id: "laundry-a", name: "Laundry Block A", type: "laundry", group: "laundry", halfLifeMin: 40, capacity: 8 },
  { id: "laundry-b", name: "Laundry Block B", type: "laundry", group: "laundry", halfLifeMin: 40, capacity: 6 },
];

export const defaultById = new Map(DEFAULT_PLACES.map((p) => [p.id, p]));

export const isCount = (place) => place.capacity != null;

export const placeMeta = (p) => ({
  id: p.id,
  name: p.name,
  type: p.type,
  group: p.group,
  capacity: p.capacity ?? null,
});

/**
 * Validate an admin-supplied place definition. Returns { ok: true, value } with a clean object,
 * or { ok: false, errors: { field: message } }.
 */
export function validatePlace(input) {
  const errors = {};
  const id = typeof input?.id === "string" ? input.id.trim() : "";
  const name = typeof input?.name === "string" ? input.name.trim() : "";
  const halfLifeMin = input?.halfLifeMin;
  const capacity = input?.capacity ?? null;

  if (!/^[a-z0-9][a-z0-9-]{1,31}$/.test(id)) errors.id = "2-32 characters: lowercase letters, digits and hyphens";
  if (name.length < 1 || name.length > 60) errors.name = "1-60 characters";
  if (!TYPES.includes(input?.type)) errors.type = `one of: ${TYPES.join(", ")}`;
  if (!GROUPS.includes(input?.group)) errors.group = `one of: ${GROUPS.join(", ")}`;
  if (!Number.isInteger(halfLifeMin) || halfLifeMin < 1 || halfLifeMin > 240) {
    errors.halfLifeMin = "a whole number of minutes, 1-240";
  }
  if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1 || capacity > 50)) {
    errors.capacity = "empty (crowd levels) or a whole number 1-50 (machines)";
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { id, name, type: input.type, group: input.group, halfLifeMin, capacity } };
}

export function validValue(place, v) {
  if (!Number.isInteger(v)) return false;
  return isCount(place) ? v >= 0 && v <= place.capacity : v >= 1 && v <= 5;
}

export function valueRange(place) {
  return isCount(place) ? `0-${place.capacity}` : "1-5";
}

/** Raw user value -> internal 1-5 level. All machines free = 1, none free = 5. */
export function toLevel(place, raw) {
  const level = isCount(place) ? 1 + 4 * (1 - raw / place.capacity) : raw;
  return Math.round(level * 100) / 100;
}

/** Internal level -> estimated number of free machines. */
export function freeEstimate(place, level) {
  return Math.round((place.capacity * (5 - level)) / 4);
}
