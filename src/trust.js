// Trust layer: pure functions, no Redis. Two ideas:
//  1. Outlier damping: a report far from the (weighted) median of the others counts for less.
//  2. Reputation: reporters whose past reports matched later consensus count for more.

export const REP_DEFAULT = 1;
export const REP_MIN = 0.3;
export const REP_MAX = 2;

export const clampRep = (r) => Math.min(REP_MAX, Math.max(REP_MIN, r));

/** items: [{ value, weight }] -> weighted median value (null if empty). */
export function weightedMedian(items) {
  const sorted = items.filter((i) => i.weight > 0).sort((a, b) => a.value - b.value);
  if (sorted.length === 0) return null;
  const total = sorted.reduce((s, i) => s + i.weight, 0);
  let acc = 0;
  for (const it of sorted) {
    acc += it.weight;
    if (acc >= total / 2) return it.value;
  }
  return sorted[sorted.length - 1].value;
}

/**
 * distance 0..tolerance -> 1 (no penalty); beyond that the weight falls off as 1/(1+excess),
 * never below `floor`. With tolerance 1: distance 2 -> 0.5, 3 -> 0.33, 4 -> 0.25.
 */
export function outlierFactor(distance, { tolerance = 1, floor = 0.2 } = {}) {
  if (distance <= tolerance) return 1;
  return Math.max(floor, 1 / (1 + (distance - tolerance)));
}

/**
 * base: [{ value, weight, ts, fresh? }]. A report is an outlier when it contradicts the people who
 * reported *around the same time* (within `windowMs`): its value is compared with the weighted
 * median of those neighbours. Comparing with neighbours rather than with everyone matters: when a
 * place genuinely changes (quiet -> packed), old reports agree with their own neighbours and new
 * reports agree with theirs, so nobody honest is flagged. A report needs at least `minNeighbours`
 * neighbours to be judged at all (no consensus, no outlier).
 * Reports marked `fresh: false` are old enough that time decay already discounts them; they are
 * never judged. Returns { weights, outliers } in input order.
 */
export function dampOutliers(
  base,
  { minNeighbours = 2, windowMs = 10 * 60_000, tolerance = 1, floor = 0.2 } = {}
) {
  let outliers = 0;
  const weights = base.map((b, i) => {
    if (b.fresh === false) return b.weight;
    const neighbours = base.filter((o, j) => j !== i && Math.abs(o.ts - b.ts) <= windowMs);
    if (neighbours.length < minNeighbours) return b.weight;
    const dist = Math.abs(b.value - weightedMedian(neighbours));
    if (dist > tolerance) outliers++;
    return b.weight * outlierFactor(dist, { tolerance, floor });
  });
  return { weights, outliers };
}

/**
 * Judge one old report against what *other* people said around the same time.
 * all: [{ value, userId, ts }]
 * -> { settled: false } when there isn't enough evidence yet, else { settled: true, agreed }
 */
export function settleReport(report, all, { windowMs = 15 * 60_000, minOthers = 2, tolerance = 1 } = {}) {
  const others = all.filter(
    (r) => r.userId !== report.userId && Math.abs(r.ts - report.ts) <= windowMs
  );
  if (others.length < minOthers) return { settled: false };
  const median = weightedMedian(others.map((o) => ({ value: o.value, weight: 1 })));
  return { settled: true, agreed: Math.abs(report.value - median) <= tolerance };
}

/** Slow to earn, quick to lose. Rounded so Redis doesn't accumulate float noise. */
export function nextReputation(rep, agreed) {
  const next = clampRep(rep + (agreed ? 0.05 : -0.1));
  return Math.round(next * 1000) / 1000;
}
