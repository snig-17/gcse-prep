// Mastery state machine. Pure functions: no I/O, no clock, no scheduling.
//
// The two-tier rule (spec 7.4): closed_timed and closed_untimed can both reach
// `correct`; ONLY closed_timed can reach `retained`; `timed` and `open` change
// nothing at all. Every ambiguous edge below resolves to the LESS permissive
// outcome, because a false "known" tells the student she is exam-ready when she
// is not.

export type MasteryState = "unseen" | "attempted" | "correct" | "retained" | "decayed";
export type Conditions = "closed_timed" | "closed_untimed" | "timed" | "open";

export type MasteryRow = {
  statementId: number;
  state: MasteryState;
  /** ISO timestamp of the latest closed-book correct attempt (timed or not). */
  lastCorrectAt: string | null;
  /** ISO timestamp anchoring the retention gap; only closed_timed correct attempts set it. */
  lastTimedCorrectAt: string | null;
  /**
   * Latest closed-book attempt applied by nextState. Never written by applyDecay.
   * Callers must supply full ISO timestamps with time-of-day, not date-only values.
   * Batched per-question attempts from one paper are expected to share an instant
   * and are treated as concurrent, not late.
   */
  lastAttemptAt: string | null;
  updatedAt: string;
};

export type Attempt = { conditions: Conditions; correct: boolean; at: Date };

export const MS_PER_DAY = 86_400_000;

/** Default minimum days between two closed_timed correct attempts before `retained`. */
export const DEFAULT_RETAIN_GAP_DAYS = 7;

// There is deliberately no default decay interval: `applyDecay`'s interval is supplied
// by the caller (Task 6's `intervalDays`) because it contracts as the exam approaches.

function assertPositiveDays(name: string, days: number): void {
  if (!Number.isFinite(days) || days <= 0) {
    throw new RangeError(`${name} must be a positive, finite number of days (got ${days})`);
  }
}

/** Whole-day-fraction elapsed from an ISO timestamp to `at`; NaN if unparseable or null. */
function daysBetween(fromIso: string | null, at: Date): number {
  if (fromIso === null) return Number.NaN;
  return (at.getTime() - Date.parse(fromIso)) / MS_PER_DAY;
}

function laterIso(a: string | null, b: string): string {
  if (a === null) return b;
  const pa = Date.parse(a);
  return Number.isNaN(pa) || pa < Date.parse(b) ? b : a;
}

export function nextState(current: MasteryRow, attempt: Attempt, retainGapDays: number): MasteryRow {
  assertPositiveDays("retainGapDays", retainGapDays);

  const closed = attempt.conditions === "closed_timed" || attempt.conditions === "closed_untimed";
  // timed, open, and anything unrecognised: no change whatsoever.
  if (!closed) return current;

  const atIso = attempt.at.toISOString();

  if (!attempt.correct) {
    // A failed closed-book attempt invalidates earlier timed evidence, so it can
    // never be banked toward `retained` later.
    const state: MasteryState =
      current.state === "decayed" ? "decayed" : "attempted"; // unseen/attempted/correct/retained -> attempted
    return {
      ...current,
      state,
      lastTimedCorrectAt: null,
      lastAttemptAt: laterIso(current.lastAttemptAt, atIso),
      updatedAt: laterIso(current.updatedAt, atIso),
    };
  }

  const timed = attempt.conditions === "closed_timed";
  const lastCorrectAt = laterIso(current.lastCorrectAt, atIso);
  const updatedAt = laterIso(current.updatedAt, atIso);
  const lastAttemptAt = laterIso(current.lastAttemptAt, atIso);
  // A correct attempt dated STRICTLY before the last recorded ATTEMPT establishes NO timed
  // evidence (an attempt at the same instant is concurrent, e.g. one paper's
  // batch): we cannot tell a genuine late log from evidence predating a failure. This
  // compares against lastAttemptAt, never updatedAt: decay stamps updatedAt, and a paper
  // sat before a decay run but uploaded after it is the normal path, not a late log.
  const late =
    current.lastAttemptAt !== null &&
    attempt.at.getTime() < Date.parse(current.lastAttemptAt);

  if (current.state === "retained") {
    // Passing never demotes. Only a timed pass refreshes the evidence that certified it.
    return {
      ...current,
      lastCorrectAt,
      lastTimedCorrectAt: timed ? laterIso(current.lastTimedCorrectAt, atIso) : current.lastTimedCorrectAt,
      lastAttemptAt,
      updatedAt,
    };
  }

  if (!timed || late) {
    // Untimed (or late-logged) can reach `correct` from anywhere below retained, but
    // records no timed evidence. An existing anchor survives only while the row is
    // still `correct`; from any other state it is expired (decayed/failed) and must not
    // be laundered back into play.
    return {
      ...current,
      state: "correct",
      lastCorrectAt,
      lastTimedCorrectAt: current.state === "correct" ? current.lastTimedCorrectAt : null,
      lastAttemptAt,
      updatedAt,
    };
  }

  // closed_timed correct. `retained` only from `correct`, and only with a prior timed
  // correct at least the gap earlier. NaN (null/garbage anchor) fails the comparison.
  const elapsed = daysBetween(current.lastTimedCorrectAt, attempt.at);
  if (current.state === "correct" && elapsed >= retainGapDays) {
    return { ...current, state: "retained", lastCorrectAt, lastTimedCorrectAt: atIso, lastAttemptAt, updatedAt };
  }

  // Inside the gap the ORIGINAL anchor is kept; otherwise frequent practice would keep
  // pushing the clock forward and never reach `retained`. A missing, unparseable or
  // future-dated anchor (or one carried over from before a lapse) is replaced.
  const anchorValid = current.state === "correct" && elapsed >= 0 && Number.isFinite(elapsed);
  return {
    ...current,
    state: "correct",
    lastCorrectAt,
    lastTimedCorrectAt: anchorValid ? current.lastTimedCorrectAt : atIso,
    lastAttemptAt,
    updatedAt,
  };
}

/**
 * Recompute decay as of `now`. `correct` decays from its last correct attempt;
 * `retained` decays from its last TIMED correct (untimed practice does not keep
 * exam-readiness alive). Reaching the interval exactly counts as decayed, and a
 * missing or unparseable timestamp decays too.
 */
export function applyDecay(row: MasteryRow, now: Date, intervalDays: number): MasteryRow {
  assertPositiveDays("intervalDays", intervalDays);
  if (row.state !== "correct" && row.state !== "retained") return row;

  const since = row.state === "retained" ? row.lastTimedCorrectAt : row.lastCorrectAt;
  const elapsed = daysBetween(since, now);
  const fresh = Number.isFinite(elapsed) && elapsed < intervalDays;
  return fresh ? row : { ...row, state: "decayed", updatedAt: now.toISOString() };
}
