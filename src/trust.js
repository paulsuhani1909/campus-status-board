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
 * base: [{ value, weight, fresh? }]. Damping only kicks in once there is enough evidence
 * to call something a "consensus" (at least `minReports` reports and `minWeight` total weight).
 * Reports marked `fresh: false` are old enough that time decay already discounts them; they are
 * never judged as outliers, otherwise a place that is genuinely trending would look like it is
 * full of "odd" reports. Returns { weights, outliers } in input order.
 */
export function dampOutliers(
  base,
  { minReports = 3, minWeight = 1.5, tolerance = 1, floor = 0.2 } = {}
) {
  const total = base.reduce((s, b) => s + b.weight, 0);
  if (base.length < minReports || total < minWeight) {
    return { weights: base.map((b) => b.weight), outliers: 0 };
  }
  const median = weightedMedian(base);
  let outliers = 0;
  const weights = base.map((b) => {
    if (b.fresh === false) return b.weight;
    const dist = Math.abs(b.value - median);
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
