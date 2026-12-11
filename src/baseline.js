// "What is typical for this time?" Pure functions, no Redis.
//
// Slots are (weekday | weekend) x hour-of-day in the campus timezone: 48 slots. Weekdays are
// pooled on purpose: a Tuesday at noon looks like a Thursday at noon, and pooling means a slot
// has real data after 3 days instead of 3 weeks.
//
// Each slot keeps an exponentially-forgotten running mean, stored as { sum, n, days, lastDay }:
//   sum = sum * FORGET + level,  n = n * FORGET + 1,  mean = sum / n
// Old behaviour fades over roughly a month, so the baseline follows the semester.

export const FORGET = 1 - 1 / 2400; // ~ four weeks of 30s ticks landing in the same weekday slot
export const MIN_SAMPLES = 60; // effective samples (~half an hour of ticks) before trusting a slot
export const MIN_DAYS = 3; // distinct days seen in the slot
export const DELTA = 0.75; // levels away from typical before we say "busier"/"quieter"

const round2 = (x) => Math.round(x * 100) / 100;
const cache = new Map();
const fmt = (key, make) => {
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key);
};

/** e.g. "wd:10" (weekday, 10:00-10:59) or "we:14" (weekend, 14:00-14:59) in `timeZone`. */
export function slotKey(ts, timeZone) {
  const f = fmt(`slot:${timeZone}`, () =>
    new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", hour: "2-digit", hourCycle: "h23" })
  );
  const parts = f.formatToParts(new Date(ts));
  const weekday = parts.find((p) => p.type === "weekday").value;
  const hour = parts.find((p) => p.type === "hour").value.padStart(2, "0");
  return `${weekday === "Sat" || weekday === "Sun" ? "we" : "wd"}:${hour}`;
}

/** Calendar date in `timeZone`, e.g. "2026-12-11". Used to count distinct days. */
export function dayKey(ts, timeZone) {
  const f = fmt(`day:${timeZone}`, () =>
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
  );
  return f.format(new Date(ts));
}

export function updateBaseline(prev, level, day, forget = FORGET) {
  return {
    sum: (prev?.sum ?? 0) * forget + level,
    n: (prev?.n ?? 0) * forget + 1,
    days: (prev?.days ?? 0) + (prev?.lastDay === day ? 0 : 1),
    lastDay: day,
  };
}

export const serialize = (e) => `${e.sum.toFixed(3)}:${e.n.toFixed(3)}:${e.days}:${e.lastDay}`;

export function parseEntry(str) {
  if (!str) return null;
  const [sum, n, days, lastDay] = str.split(":");
  return { sum: Number(sum), n: Number(n), days: Number(days), lastDay };
}

/**
 * Compare the current level with the slot's typical level.
 * Returns null until the slot has enough history, else { level, vs: "busier"|"quieter"|"typical" }.
 */
export function compareToBaseline(level, entry, { minSamples = MIN_SAMPLES, minDays = MIN_DAYS, delta = DELTA } = {}) {
  if (level == null || !entry || entry.n < minSamples || entry.days < minDays) return null;
  const mean = entry.sum / entry.n;
  const diff = level - mean;
  return { level: round2(mean), vs: diff > delta ? "busier" : diff < -delta ? "quieter" : "typical" };
}
