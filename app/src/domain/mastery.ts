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
   * Full ISO timestamps with time-of-day are preferred, but correctness does not depend
   * on it: see `lastFailureAt`. Batched per-question attempts from one paper are expected
   * to share an instant and are treated as concurrent, not late.
   */
  lastAttemptAt: string | null;
  /**
   * Latest closed-book FAILURE applied by nextState. Written only by the failure branch,
   * never by applyDecay, and never moved backwards. Timed evidence requires a correct
   * timed attempt STRICTLY AFTER this instant, which is what keeps a same-instant
   * wrong/right pair on one statement (two questions in one paper, processed in arbitrary
   * order) from certifying retention off the paper she partly failed. It also makes
   * date-only timestamps - where a whole day collapses to midnight - fail closed.
   */
  lastFailureAt: string | null;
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

/**
 * Is `at` strictly before the recorded instant? A null record is no constraint; an
 * UNPARSEABLE record blocks (fails closed): if we cannot order the attempt against the
 * row's history we assume the ordering that grants no evidence.
 */
function strictlyBefore(at: Date, iso: string | null): boolean {
  if (iso === null) return false;
  const t = Date.parse(iso);
  return Number.isNaN(t) || at.getTime() < t;
}

/** As `strictlyBefore`, but the same instant also counts (fails closed on garbage too). */
function atOrBefore(at: Date, iso: string | null): boolean {
  if (iso === null) return false;
  const t = Date.parse(iso);
  return Number.isNaN(t) || at.getTime() <= t;
}

export function nextState(current: MasteryRow, attempt: Attempt, retainGapDays: number): MasteryRow {
  assertPositiveDays("retainGapDays", retainGapDays);

  const closed = attempt.conditions === "closed_timed" || attempt.conditions === "closed_untimed";
  // timed, open, and anything unrecognised: no change whatsoever.
  if (!closed) return current;

  const atIso = attempt.at.toISOString();

  if (!attempt.correct) {
    // A failed closed-book attempt invalidates earlier timed evidence, so it can
    // never be banked toward `retained` later. This holds for a LATE-LOGGED failure too:
    // a day-5 paper uploaded after a day-10 pass still demotes and still clears the
    // anchor, which silently discards that genuine later pass. Deliberate: we cannot tell
    // which attempt reflects her current grasp, so we take the pessimistic reading and
    // she re-earns retention with one more timed paper. `lastFailureAt` records the
    // failure's own date (never moving backwards), so the later pass, being strictly
    // after it, can establish fresh evidence immediately.
    const state: MasteryState =
      current.state === "decayed" ? "decayed" : "attempted"; // unseen/attempted/correct/retained -> attempted
    return {
      ...current,
      state,
      lastTimedCorrectAt: null,
      lastAttemptAt: laterIso(current.lastAttemptAt, atIso),
      lastFailureAt: laterIso(current.lastFailureAt, atIso),
      updatedAt: laterIso(current.updatedAt, atIso),
    };
  }

  const timed = attempt.conditions === "closed_timed";
  const lastCorrectAt = laterIso(current.lastCorrectAt, atIso);
  const updatedAt = laterIso(current.updatedAt, atIso);
  const lastAttemptAt = laterIso(current.lastAttemptAt, atIso);
  // Two independent reasons a correct attempt establishes NO timed evidence:
  //
  // `late`: dated STRICTLY before the last recorded ATTEMPT. An attempt at the same
  // instant is concurrent, not late (one paper's per-question batch), so a whole paper
  // keeps its evidence. This compares against lastAttemptAt, never updatedAt: decay
  // stamps updatedAt, and a paper sat before a decay run but uploaded after it is the
  // normal path, not a late log.
  //
  // `voided`: dated AT OR BEFORE the last recorded FAILURE. At-or-before, not strictly
  // before, because one paper's attempts share an instant: a wrong question and a right
  // question on the same statement in the same paper must not certify retention, in
  // EITHER processing order. (Pass-then-fail already fails closed - the failure clears the
  // anchor - so gating at the same instant makes the pair deterministic.) This is also
  // what makes a date-only timestamp safe, since the whole day collapses to midnight.
  const late = strictlyBefore(attempt.at, current.lastAttemptAt);
  const voided = atOrBefore(attempt.at, current.lastFailureAt);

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

  if (!timed || late || voided) {
    // Untimed (or late-logged, or failure-voided) can reach `correct` from anywhere below
    // retained, but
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
  // `elapsed >= 0` alone also rejects a missing or unparseable anchor, because daysBetween
  // returns NaN for those and `NaN >= 0` is false. No separate finiteness check is needed.
  const anchorValid = current.state === "correct" && elapsed >= 0;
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
 *
 * Never writes lastAttemptAt or lastFailureAt: decay is a clock event, not an attempt.
 * `updatedAt` only ever moves forward, as in nextState, so a decay run dated before the
 * row's last write cannot rewind it.
 */
export function applyDecay(row: MasteryRow, now: Date, intervalDays: number): MasteryRow {
  assertPositiveDays("intervalDays", intervalDays);
  if (row.state !== "correct" && row.state !== "retained") return row;

  const since = row.state === "retained" ? row.lastTimedCorrectAt : row.lastCorrectAt;
  const elapsed = daysBetween(since, now);
  const fresh = Number.isFinite(elapsed) && elapsed < intervalDays;
  return fresh ? row : { ...row, state: "decayed", updatedAt: laterIso(row.updatedAt, now.toISOString()) };
}
