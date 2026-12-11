// Pure functions only: no Redis, no clocks. Easy to unit test.
import { dampOutliers } from "./trust.js";

// reports older than two half-lives (weight < 0.25) are no longer judged as outliers
const FRESH_DECAY = 0.25;

/** Weight of a report that is `ageMs` old: 1 when fresh, 0.5 after one half-life. */
export function weight(ageMs, halfLifeMs) {
  return Math.pow(0.5, Math.max(0, ageMs) / halfLifeMs);
}

/**
 * reports: [{ value: number, ts: epochMs, rep?: number }]   (value is the internal 1-5 level)
 * returns: { level, confidence, state, reports, outliers, lastReportAt }
 *   level         weighted average of report values (null if no data)
 *   confidence    0..1, saturates when total weight reaches `fullConfidenceWeight`
 *   state         "live" | "stale" | "unknown"
 *   outliers      how many reports were down-weighted as outliers
 *   lastReportAt  epochMs of the newest report (null if none)
 *
 * Each report's weight = time decay x reporter reputation x outlier damping.
 */
export function computeStatus(
  reports,
  now,
  halfLifeMs,
  { fullConfidenceWeight = 3, staleBelow = 0.15, damping } = {}
) {
  if (reports.length === 0) {
    return { level: null, confidence: 0, state: "unknown", reports: 0, outliers: 0, lastReportAt: null };
  }

  const base = reports.map((r) => {
    const decay = weight(now - r.ts, halfLifeMs);
    return { value: r.value, ts: r.ts, weight: decay * (r.rep ?? 1), fresh: decay >= FRESH_DECAY };
  });
  const { weights, outliers } = dampOutliers(base, damping);

  let num = 0;
  let den = 0;
  let lastReportAt = null;
  reports.forEach((r, i) => {
    num += r.value * weights[i];
    den += weights[i];
    if (lastReportAt === null || r.ts > lastReportAt) lastReportAt = r.ts;
  });

  if (den === 0) {
    return { level: null, confidence: 0, state: "unknown", reports: 0, outliers: 0, lastReportAt: null };
  }

  const confidence = Math.min(1, den / fullConfidenceWeight);
  return {
    level: Math.round((num / den) * 100) / 100,
    confidence: Math.round(confidence * 1000) / 1000,
    state: confidence < staleBelow ? "stale" : "live",
    reports: reports.length,
    outliers,
    lastReportAt,
  };
}
