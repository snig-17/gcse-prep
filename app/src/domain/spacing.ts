// Spacing interval. Pure. The interval CONTRACTS as the exam approaches: far out she
// can leave a topic alone for weeks, close in it has to come round every few days.
// Feeds mastery.applyDecay (how long before `correct`/`retained` count as decayed) and
// the scheduler's staleness term.

/** Piecewise-linear anchors: [days to exam, interval in days]. Tunable; keep ascending. */
export const INTERVAL_ANCHORS: ReadonlyArray<readonly [number, number]> = [
  [0, 2],
  [40, 7], // brief: ~7 at 40 days out
  [100, 17.5], // brief: 14-21 at 100
  [180, 28], // brief: 21-35 at 180
];

/** Beyond the last anchor the interval is held here rather than extrapolated. */
export const MAX_INTERVAL_DAYS = 35;

/** Interval used when no exam date is usable (no papers known, or all dates unverified). */
export const DEFAULT_DAYS_TO_EXAM = 120;

export function intervalDays(daysToExam: number): number {
  if (Number.isNaN(daysToExam)) throw new RangeError("daysToExam must be a number");
  const first = INTERVAL_ANCHORS[0];
  const last = INTERVAL_ANCHORS[INTERVAL_ANCHORS.length - 1];
  if (daysToExam <= first[0]) return first[1]; // exam today or already past: tightest
  if (daysToExam >= last[0]) return Math.min(MAX_INTERVAL_DAYS, last[1]);
  for (let i = 1; i < INTERVAL_ANCHORS.length; i++) {
    const [d0, v0] = INTERVAL_ANCHORS[i - 1];
    const [d1, v1] = INTERVAL_ANCHORS[i];
    if (daysToExam <= d1) return v0 + ((daysToExam - d0) / (d1 - d0)) * (v1 - v0);
  }
  return last[1];
}
