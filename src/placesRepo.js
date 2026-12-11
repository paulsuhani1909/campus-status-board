import { DEFAULT_PLACES } from "./places.js";

const KEY = "places"; // hash: id -> JSON definition
const SEEDED = "places:seeded"; // marker so deleted defaults don't come back on restart

// Every instance reads straight from Redis (a hash of a few dozen entries), so an edit made on
// one instance is visible to all of them immediately, with nothing to invalidate.
export function createPlacesRepo(redis) {
  const sortKey = (a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || a.id.localeCompare(b.id);

  async function list() {
    const all = await redis.hGetAll(KEY);
    return Object.values(all).map((j) => JSON.parse(j)).sort(sortKey);
  }

  async function get(id) {
    const json = await redis.hGet(KEY, id);
    return json ? JSON.parse(json) : null;
  }

  /** false if the id already exists. */
  async function create(place) {
    return Boolean(await redis.hSetNX(KEY, place.id, JSON.stringify({ ...place, createdAt: Date.now() })));
  }

  /** Replace the editable fields; id and creation time are kept. null if it doesn't exist. */
  async function update(id, fields) {
    const current = await get(id);
    if (!current) return null;
    const next = { ...fields, id, createdAt: current.createdAt };
    await redis.hSet(KEY, id, JSON.stringify(next));
    return next;
  }

  /** Delete a place and everything recorded about it. */
  async function remove(id) {
    const removed = await redis.hDel(KEY, id);
    if (!removed) return false;
    await redis.del([`reports:${id}`, `pending:${id}`, `history:${id}`, `baseline:${id}`]);
    return true;
  }

  /** First boot only: write the default places once. Returns true if it seeded. */
  async function seedDefaults() {
    if (!(await redis.set(SEEDED, "1", { NX: true }))) return false;
    let t = Date.now();
    for (const p of DEFAULT_PLACES) await redis.hSetNX(KEY, p.id, JSON.stringify({ ...p, createdAt: t++ }));
    return true;
  }

  /** Demo/seed helper: throw away the current list and start from the defaults again. */
  async function resetToDefaults() {
    await redis.del([KEY, SEEDED]);
    return seedDefaults();
  }

  return { list, get, create, update, remove, seedDefaults, resetToDefaults };
}
