// Scheduler: decides what she does next. Pure functions over rows, no I/O, and no clock
// beyond the `now` passed in. Weighted scoring, NOT lexicographic: `unseen` is weighted
// heavily but a badly decayed statement outranks it, and a revisit share of the day is
// reserved so ~550 untouched statements cannot starve every revisit for months.
//
// ORDERING CONTRACT: this module consumes `state` as given. Run `applyDecay` first, with
// `intervalDays(daysToExamFor(papers, now))`, so a row's decayed state and this module's
// sense of due-ness derive the interval identically. The nightly decay job must use
// `daysToExamFor`, not its own derivation.

import { MS_PER_DAY, type MasteryState } from "./mastery";
import { DEFAULT_DAYS_TO_EXAM, intervalDays } from "./spacing";

// ---- Tunable constants (a human is expected to tune these) ----

/** Base weight by mastery state. */
export const STATE_WEIGHT: Readonly<Record<MasteryState, number>> = {
  unseen: 10,
  attempted: 7,
  decayed: 6,
  correct: 3,
  retained: 1,
};
/** Extra weight per interval overdue (elapsed / interval), for states with an anchor. */
export const STALENESS_WEIGHT = 1.5;
/** Overdue ratio is capped here so one ancient row cannot dominate. */
export const STALENESS_CAP = 3;
/** `correct`/`retained` only enter the queue once this fraction of the interval has elapsed. */
export const DUE_FRACTION = 0.75;

/** Weight of the paper-proximity factor (0..1). */
export const PROXIMITY_WEIGHT = 4;
/** Days out at which proximity reaches 0. */
export const PROXIMITY_HORIZON_DAYS = 180;
/**
 * Proximity never drops below this while any paper that assesses the statement is still
 * ahead. This is what keeps core content warm after its own Paper 1.
 */
export const PROXIMITY_FLOOR = 0.3;
/** What proximity is worth when the exam date is not trustworthy. */
export const NEUTRAL_PROXIMITY = 0.5;
/** How much of an UNVERIFIED date's proximity signal is believed (0 = none, 1 = fully). */
export const UNVERIFIED_DATE_CONFIDENCE = 0.25;

/** Same error category this many times in recent attempts counts as a cluster. */
export const CLUSTER_MIN_COUNT = 3;
/**
 * How far back a loss counts towards a cluster. Losses older than this are history, not a habit:
 * without a bound, ten losses from November still read as "keeps going wrong the same way" in
 * April, and a statement answered correctly under timed conditions eleven days ago was being told
 * it kept going wrong. The reason string quotes this number, so the claim is checkable.
 * db/readmodel.ts bounds its loss query by the same constant - it is the single source of truth.
 */
export const ERROR_WINDOW_DAYS = 21;
export const CLUSTER_WEIGHT = 2;
export const CLUSTER_CAP = 5;

/** Share of daily capacity guaranteed to non-unseen work while any such work is waiting. */
export const REVISIT_MIN_SHARE = 0.4;

export type Action = "learn" | "retrieve" | "drill" | "paper";
export const ESTIMATED_MINUTES: Readonly<Record<Action, number>> = {
  learn: 15,
  retrieve: 5,
  drill: 10,
  // One statement's worth of questions inside a timed paper, at roughly exam rate. It is a SHARE
  // of a paper she sits on paper and uploads (§7.3's "scheduled paper" row), NOT the cost of
  // declaring she did it: a `paper` card carries no record button, only a link to the Log screen,
  // and `closed_timed` cannot be self-declared at all (db/attempts.ts SELF_TEST_CONDITIONS).
  // Several `paper` items in one day therefore describe ONE sitting that covers them.
  paper: 8,
};

// ---- Types ----

export type PaperDate = {
  /** 1 or 2 (J277 and the sciences both have two papers). */
  paperNumber: number;
  date: Date;
  /** exam_paper.verified. Every Pearson/OCR date in the first build is false. */
  verified: boolean;
};

/** How a subject maps statements to papers. */
export type PaperShape = {
  assessedOnPaper1: boolean;
  /**
   * Sciences: Paper 2 assesses ALL content, so only the unflagged statements are
   * Paper-2-only. J277: false, topics 1.x and 2.x genuinely split by paper.
   */
  paper2AssessesAll: boolean;
};

export type ScoredInput = {
  statementId: number;
  state: MasteryState;
  /** ISO timestamps from the mastery row. */
  lastCorrectAt: string | null;
  lastTimedCorrectAt: string | null;
  /** Error-category names of recent failures on this statement. */
  recentErrors: string[];
  /** Papers that assess this statement; resolve with `assessingPapers`. */
  papers: PaperDate[];
};

export type QueueItem = {
  statementId: number;
  action: Action;
  reason: string;
  estimatedMinutes: number;
  /** True when the exam-proximity signal rested only on unverified dates. */
  datesUnverified?: boolean;
};

// ---- Paper resolution ----

/** The papers that assess a statement, for either subject shape. */
export function assessingPapers(shape: PaperShape, papers: PaperDate[]): PaperDate[] {
  if (shape.paper2AssessesAll) {
    return shape.assessedOnPaper1 ? papers : papers.filter((p) => p.paperNumber >= 2);
  }
  return papers.filter((p) => (shape.assessedOnPaper1 ? p.paperNumber === 1 : p.paperNumber >= 2));
}

// ---- Internals ----

const daysUntil = (d: Date, now: Date): number => (d.getTime() - now.getTime()) / MS_PER_DAY;

/** Per-paper proximity, 0..1, blended toward neutral for unverified dates. */
function paperProximity(p: PaperDate, now: Date): number {
  const raw = 1 - Math.min(1, Math.max(0, daysUntil(p.date, now) / PROXIMITY_HORIZON_DAYS));
  return p.verified ? raw : NEUTRAL_PROXIMITY + (raw - NEUTRAL_PROXIMITY) * UNVERIFIED_DATE_CONFIDENCE;
}

/**
 * Days to the exam that sets a statement's spacing interval. Only a VERIFIED upcoming
 * paper counts; an unverified date (or none, or only past-looking ones) falls back to
 * DEFAULT_DAYS_TO_EXAM, so a wrong search-derived date cannot tighten her schedule.
 */
export function daysToExamFor(papers: PaperDate[], now: Date): number {
  const verifiedAhead = papers.filter((p) => p.verified && p.date.getTime() > now.getTime());
  return verifiedAhead.length > 0
    ? Math.min(...verifiedAhead.map((p) => daysUntil(p.date, now)))
    : DEFAULT_DAYS_TO_EXAM;
}

type Proximity = { value: number; unverifiedOnly: boolean; daysToExam: number };

function proximity(s: ScoredInput, now: Date): Proximity {
  const ahead = s.papers.filter((p) => p.date.getTime() > now.getTime());
  if (ahead.length === 0) {
    // Nothing ahead. Either all verified-past (finished: see isStillAssessed) or only
    // unverified dates that look past: believe nothing, stay neutral.
    return { value: NEUTRAL_PROXIMITY, unverifiedOnly: s.papers.length > 0, daysToExam: daysToExamFor(s.papers, now) };
  }
  const value = Math.max(PROXIMITY_FLOOR, ...ahead.map((p) => paperProximity(p, now)));
  return { value, unverifiedOnly: !ahead.some((p) => p.verified), daysToExam: daysToExamFor(s.papers, now) };
}

/** False once every paper assessing the statement has verifiably been sat. */
export function isStillAssessed(s: ScoredInput, now: Date): boolean {
  if (s.papers.length === 0) return true; // no date information: do not drop work
  // An unverified date that looks past may simply be wrong, so it never retires content.
  return s.papers.some((p) => p.date.getTime() > now.getTime() || !p.verified);
}

function anchorIso(s: ScoredInput): string | null {
  return s.state === "retained" ? s.lastTimedCorrectAt : s.lastCorrectAt;
}

/** Days since the decay anchor; Infinity when missing/unparseable (decays, as in mastery). */
function daysSinceAnchor(s: ScoredInput, now: Date): number {
  const iso = anchorIso(s);
  const t = iso === null ? Number.NaN : Date.parse(iso);
  return Number.isNaN(t) ? Number.POSITIVE_INFINITY : (now.getTime() - t) / MS_PER_DAY;
}

function overdueRatio(s: ScoredInput, now: Date, interval: number): number {
  if (s.state === "unseen" || s.state === "attempted") return 0;
  return Math.min(STALENESS_CAP, Math.max(0, daysSinceAnchor(s, now) / interval));
}

type Cluster = { category: string; count: number } | null;

function errorCluster(errors: string[]): Cluster {
  const counts = new Map<string, number>();
  for (const e of errors) counts.set(e, (counts.get(e) ?? 0) + 1);
  let best: Cluster = null;
  for (const [category, count] of counts) {
    if (count >= CLUSTER_MIN_COUNT && (best === null || count > best.count)) best = { category, count };
  }
  return best;
}

const humanise = (category: string): string => category.replace(/_/g, " ");

// ---- Tie rotation (spec 7.3a) ----
//
// Scores tie constantly: 642 statements start `unseen` with identical inputs, and only the
// first few fit a 60-minute day. Breaking those ties by statementId alone served the SAME
// four statements every day for ever - the final review's probe saw 43,44,45,46 on days 0,
// 1, 7 and 14 - which reads as a broken tool even when the scoring is right. So ties rotate
// on a per-day seed: deterministic (same day in, same queue out, so a reload is stable and
// the ordering is still independent of input order), different tomorrow.

/** UTC day number of `now`. The rotation seed; it changes at midnight UTC and nowhere else. */
export const dayIndex = (now: Date): number => Math.floor(now.getTime() / MS_PER_DAY);

/** Deterministic, well-spread key for (statement, day). No I/O, no Math.random. */
export function rotationKey(statementId: number, day: number): number {
  let h = Math.imul(statementId | 0, 2654435761) ^ Math.imul(day | 0, 40503);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  h = Math.imul(h ^ (h >>> 13), 3266489917);
  return (h ^ (h >>> 16)) >>> 0;
}

// ---- Public API ----

export function scoreStatement(s: ScoredInput, now: Date): number {
  const prox = proximity(s, now);
  const interval = intervalDays(prox.daysToExam);
  const cluster = errorCluster(s.recentErrors);
  return (
    STATE_WEIGHT[s.state] +
    overdueRatio(s, now, interval) * STALENESS_WEIGHT +
    prox.value * PROXIMITY_WEIGHT +
    (cluster ? Math.min(cluster.count, CLUSTER_CAP) * CLUSTER_WEIGHT : 0)
  );
}

/** Is a correct/retained statement due? Other states are always eligible. */
function isDue(s: ScoredInput, now: Date, interval: number): boolean {
  if (s.state !== "correct" && s.state !== "retained") return true;
  return daysSinceAnchor(s, now) >= DUE_FRACTION * interval;
}

function describe(s: ScoredInput, now: Date, interval: number): Pick<QueueItem, "action" | "reason"> {
  const cluster = errorCluster(s.recentErrors);
  if (cluster) {
    return {
      action: "drill",
      reason: `Keeps going wrong the same way (${humanise(cluster.category)}, ${cluster.count} in the last ${ERROR_WINDOW_DAYS} days): drill that error, not the whole topic`,
    };
  }
  const days = Math.round(daysSinceAnchor(s, now));
  switch (s.state) {
    case "unseen":
      return { action: "learn", reason: "Not started yet: first pass" };
    case "attempted":
      return { action: "retrieve", reason: "Attempted but not yet answered correctly from memory" };
    case "correct":
      // `paper` is an upload, not a button: the card links to the Log screen, because only a
      // paper she sat under time and uploaded can be closed_timed evidence.
      return { action: "paper", reason: "Right so far, but only a timed closed-book paper you sit and upload will make it count as retained" };
    case "retained":
      return { action: "paper", reason: "Retained earlier: due a timed spot-check to keep it that way" };
    case "decayed": {
      // A retained statement decays from its TIMED anchor, so a topic she is actively
      // revising untimed still shows up here. That is not forgetting, and must not say so.
      const lastCorrect = s.lastCorrectAt === null ? Number.NaN : Date.parse(s.lastCorrectAt);
      const recentUntimed = !Number.isNaN(lastCorrect) && (now.getTime() - lastCorrect) / MS_PER_DAY < interval;
      return recentUntimed
        ? { action: "paper", reason: "Recent practice was untimed: needs a timed check to confirm it has stuck" }
        : {
            action: "retrieve",
            reason: Number.isFinite(days)
              ? `Last answered correctly ${days} days ago: due a refresh`
              : "No recent correct answer on record: due a refresh",
          };
    }
  }
}

export function buildQueue(inputs: ScoredInput[], capacityMinutes: number, now: Date): QueueItem[] {
  if (!Number.isFinite(capacityMinutes) || capacityMinutes <= 0) return [];

  const day = dayIndex(now);
  const candidates = inputs
    .filter((s) => isStillAssessed(s, now))
    .map((s) => {
      const prox = proximity(s, now);
      const interval = intervalDays(prox.daysToExam);
      return { s, prox, interval, score: scoreStatement(s, now) };
    })
    .filter((c) => isDue(c.s, now, c.interval))
    .map((c) => {
      const { action, reason } = describe(c.s, now, c.interval);
      const item: QueueItem = {
        statementId: c.s.statementId,
        action,
        reason,
        estimatedMinutes: ESTIMATED_MINUTES[action],
      };
      if (c.prox.unverifiedOnly && c.s.papers.length > 0) item.datesUnverified = true;
      return { item, score: c.score, unseen: c.s.state === "unseen" };
    })
    // Score first; then the day's rotation among equal scores; statementId last, so the order
    // stays total and independent of the order the inputs arrived in.
    .sort(
      (a, b) =>
        b.score - a.score ||
        rotationKey(a.item.statementId, day) - rotationKey(b.item.statementId, day) ||
        a.item.statementId - b.item.statementId,
    );

  const chosen = new Set<number>();
  let used = 0;
  let unseenUsed = 0;
  const unseenCap = capacityMinutes * (1 - REVISIT_MIN_SHARE);

  // Pass 1: score order, but unseen work may not eat the reserved revisit share.
  candidates.forEach((c, i) => {
    const m = c.item.estimatedMinutes;
    if (used + m > capacityMinutes) return;
    if (c.unseen && unseenUsed + m > unseenCap) return;
    chosen.add(i);
    used += m;
    if (c.unseen) unseenUsed += m;
  });
  // Pass 2: nothing else is waiting for the reserved share, so give it back.
  candidates.forEach((c, i) => {
    const m = c.item.estimatedMinutes;
    if (chosen.has(i) || used + m > capacityMinutes) return;
    chosen.add(i);
    used += m;
  });

  return candidates.filter((_, i) => chosen.has(i)).map((c) => c.item);
}
