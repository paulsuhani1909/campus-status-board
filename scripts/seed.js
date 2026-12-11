// Fills Redis with two hours of believable history so the UI looks alive without waiting.
//   npm run seed
// It writes reports (including one troll), reputations, and sparkline snapshots.
// Safe to re-run: it clears the keys it owns first.
import { createClient } from "redis";
import { config } from "../src/config.js";
import { places, placeById, toLevel, isCount } from "../src/places.js";
import { createStore } from "../src/store.js";

const redis = createClient({ url: config.redisUrl });
await redis.connect();
const store = createStore(redis);

const MIN = 60_000;
const now = Date.now();
const users = Array.from({ length: 14 }, (_, i) => `seed-user-${i + 1}`);
const pick = (i) => users[i % users.length];
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const bump = (t, center, width) => Math.exp(-(((t - center) / width) ** 2));

// t = minutes since the start of the 2h window (0 = 2h ago, 120 = now)
const scenarios = {
  canteen:     (t) => 1.8 + 2.8 * bump(t, 92, 14), // lunch rush that is now easing off  (-> "Getting quieter")
  "library-1": (t) => 2.2 + 0.4 * Math.sin(t / 15), // calm all day
  "library-2": (t) => 1.8 + 2.6 / (1 + Math.exp(-(t - 108) / 5)), // sudden surge  (-> "Getting busier")
  "laundry-a": (t) => 1.5 + 2.5 * (t / 120),        // machines getting used
  // laundry-b: nobody has reported, so it shows "No data yet"
};

for (const p of places) await redis.del([`reports:${p.id}`, `pending:${p.id}`, `history:${p.id}`]);
await redis.del("reputation");

let reports = 0;
for (const [id, level] of Object.entries(scenarios)) {
  const place = placeById.get(id);
  let n = 0;
  for (let t = 2; t <= 118; t += 4 + (n % 3)) {
    const noise = ((n * 7919) % 100) / 100 - 0.5; // deterministic, roughly -0.5..0.5
    const lvl = clamp(Math.round(level(t) + noise), 1, 5);
    const raw = isCount(place) ? clamp(Math.round(place.capacity * (1 - (lvl - 1) / 4)), 0, place.capacity) : lvl;
    await store.insertReport(id, pick(n++), toLevel(place, raw), now - (120 - t) * MIN);
    reports++;
  }
}

// When something really changes, many people notice and report. Library 2 suddenly fills up,
// so the last ~15 minutes are full of reports saying "packed": enough to win over the old consensus.
for (let t = 105, k = 0; t <= 119; t += 1.5, k++) {
  const lvl = clamp(Math.round(4.3 + (k % 3) * 0.4 - 0.4), 1, 5);
  await store.insertReport("library-2", users[(k + 3) % users.length], lvl, now - (120 - t) * MIN);
  reports++;
}

// One troll in the busy library: damped immediately, and loses reputation once judged.
await store.insertReport("library-1", "seed-troll", 5, now - 12 * MIN);
await store.insertReport("library-1", "seed-troll", 5, now - 9 * MIN);
await store.setReputation("seed-user-1", 1.4);
await store.setReputation("seed-user-2", 1.2);

// Replay the tick for the last two hours so sparklines and trends have data.
for (let t = 0; t <= 120; t += 0.5) {
  const ts = now - (120 - t) * MIN;
  for (const p of places) await store.saveSnapshot(await store.getStatus(p, ts), ts);
}

console.log(`Seeded ${reports} reports, plus a troll, and 2h of history. Start the server and open the UI.`);
await redis.quit();
