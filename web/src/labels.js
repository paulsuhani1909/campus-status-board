// Plain-language names for the 1-5 scale, per kind of place.
export const LABELS = {
  canteen: ["Empty", "Quiet", "Moderate", "Busy", "Packed"],
  library: ["Lots of seats", "Some seats", "Filling up", "Few seats", "Full"],
  laundry: ["All free", "Mostly free", "Half in use", "Mostly in use", "All in use"],
};

export const GROUPS = [
  { id: "eat", label: "Eat" },
  { id: "study", label: "Study" },
  { id: "laundry", label: "Laundry" },
];

export const TREND = {
  up: { icon: "↑", text: "Getting busier" },
  down: { icon: "↓", text: "Getting quieter" },
  steady: { icon: "→", text: "Holding steady" },
};

const clampLevel = (level) => Math.min(5, Math.max(1, Math.round(level)));

export const levelLabel = (type, level) => (LABELS[type] ?? LABELS.canteen)[clampLevel(level) - 1];

// mint (calm) -> lime -> sunshine -> tangerine -> coral (crowded)
const COLORS = ["#7BE0B4", "#C8EE6B", "#FFD84D", "#FF9F4A", "#FF6B8B"];
export const UNKNOWN_COLOR = "#D8D3F7";
export const levelColor = (level) => COLORS[clampLevel(level) - 1];

/** Same conversion the server uses: all machines free = level 1, none free = level 5. */
export const levelFromCount = (free, capacity) => 1 + 4 * (1 - free / capacity);

/** Same wording as the headline, for any level (used for "usually ..."). */
export function verdictAtLevel(place, level) {
  if (place.capacity != null) return `${Math.round((place.capacity * (5 - level)) / 4)} of ${place.capacity} free`;
  return levelLabel(place.type, level);
}

export const VS_TEXT = {
  busier: "Busier than usual",
  quieter: "Quieter than usual",
  typical: "Typical for this time",
};

/** The big headline for a card: "Busy", "Lots of seats", "5 of 8 free" or "No data yet". */
export function verdictFor(place, status) {
  if (status?.level == null) return "No data yet";
  if (place.capacity != null) return `${status.freeEstimate} of ${place.capacity} free`;
  return levelLabel(place.type, status.level);
}

export function timeAgo(ts, now) {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return `${h} h ${m % 60} min ago`;
}

export function mmss(totalSec) {
  const s = Math.max(0, Math.ceil(totalSec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
