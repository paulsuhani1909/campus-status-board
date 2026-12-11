// Static place list. Could move into Redis / a DB once places are user-managed.
//
// Two kinds of places:
//  - level places:  users report a crowd level 1 (empty) ... 5 (packed)
//  - count places:  `capacity` is set; users report how many machines are FREE (0..capacity)
//
// Internally everything is converted to a 1-5 "level" so decay, outlier damping
// and reputation work the same way for every place.
export const places = [
  { id: "canteen",   name: "Main Canteen",    type: "canteen", group: "eat",     halfLifeMin: 10 },
  { id: "library-1", name: "Library Floor 1", type: "library", group: "study",   halfLifeMin: 25 },
  { id: "library-2", name: "Library Floor 2", type: "library", group: "study",   halfLifeMin: 25 },
  { id: "laundry-a", name: "Laundry Block A", type: "laundry", group: "laundry", halfLifeMin: 40, capacity: 8 },
  { id: "laundry-b", name: "Laundry Block B", type: "laundry", group: "laundry", halfLifeMin: 40, capacity: 6 },
];

export const placeById = new Map(places.map((p) => [p.id, p]));

export const isCount = (place) => place.capacity != null;

export const placeMeta = (p) => ({
  id: p.id,
  name: p.name,
  type: p.type,
  group: p.group,
  capacity: p.capacity ?? null,
});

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
