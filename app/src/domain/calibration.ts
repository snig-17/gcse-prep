// Calibration, disagreement flags and teacher escalation (spec 7.2 layers 3 and 4).
//
// RULES THIS FILE EXISTS TO KEEP
//  1. `self` is her mark and is what moves mastery (via the attempt itself). `ai` and
//     `teacher` readings feed ONLY the figures in this file. Nothing here writes to mastery,
//     attempt_statement or question_attempt.
//  2. Every read filters `origin <> 'ai_pending'`: an unconfirmed draft is not evidence.
//  3. Too little data returns null, never a fabricated number.
//  4. Escalation is levels-marked questions only, hard-capped, biggest stakes first.

export type ReadingSource = "self" | "ai" | "teacher";
export type QuestionType = "short" | "calculation" | "extended_levels";

export type Disagreement = {
  attemptId: number;
  date: string;
  questionType: QuestionType;
  marksAvailable: number;
  selfMarks: number;
  otherSource: "ai" | "teacher";
  otherMarks: number;
  /** Absolute mark difference. */
  gap: number;
  /** "generous": she gave herself more than the other reader; "harsh": less. */
  direction: "generous" | "harsh";
};

export type Escalation = {
  attemptId: number;
  date: string;
  questionType: "extended_levels";
  marksAvailable: number;
  selfMarks: number;
  otherSource: "ai" | "teacher";
  otherMarks: number;
  gap: number;
  direction: "generous" | "harsh";
};

/** Fewer paired readings than this is not a measurement. */
export const MIN_CALIBRATION_SAMPLE = 3;
/**
 * A disagreement of at least this many marks puts a levels answer at the TOP of the list.
 *
 * It is no longer a filter. Design 7.2a: "every levels answer is eligible for teacher escalation,
 * which is where its real check lives". A model marking against level descriptors is not reliable
 * enough to be authoritative, so its AGREEMENT with her is not evidence either - excluding the
 * answers it happened to agree with was excluding them on the strength of a reading the spec says
 * must not be treated as a verdict. The list is still hard-capped and still ordered by gap, so the
 * answers where the readers differ most are the ones she is told to take first.
 */
export const ESCALATION_MIN_GAP = 2;
export const ESCALATION_WINDOW_DAYS = 14;

export class ReadingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReadingError";
  }
}

const SOURCES: ReadingSource[] = ["self", "ai", "teacher"];

/**
 * Prepared upsert of one reading. With `guardPending` the write is conditional on the attempt
 * STILL being ai_pending (for use inside confirmAttempt's batch, ahead of the flip).
 * Never touches mastery.
 */
export function readingStatement(
  db: D1Database,
  attemptId: number,
  source: ReadingSource,
  marks: number,
  guardPending = false,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO mark_reading (question_attempt_id, source, marks)
       SELECT ?1, ?2, ?3 ${guardPending ? "WHERE EXISTS (SELECT 1 FROM question_attempt WHERE id = ?1 AND origin = 'ai_pending')" : ""}
       ON CONFLICT(question_attempt_id, source) DO UPDATE SET marks = excluded.marks`,
    )
    .bind(attemptId, source, marks);
}

export async function recordReading(db: D1Database, attemptId: number, source: ReadingSource, marks: number): Promise<void> {
  if (!SOURCES.includes(source)) throw new ReadingError("invalid source");
  const a = await db
    .prepare("SELECT marks_available AS n, origin FROM question_attempt WHERE id = ?")
    .bind(attemptId)
    .first<{ n: number; origin: string }>();
  if (!a) throw new ReadingError(`unknown attempt ${attemptId}`);
  // A draft's marks_available and marks can still be edited at confirmation, so a reading
  // taken against it could be range-checked against the wrong denominator. Confirm first.
  if (a.origin === "ai_pending") throw new ReadingError(`attempt ${attemptId} is an unconfirmed draft; confirm it before recording readings`);
  if (!Number.isInteger(marks) || marks < 0 || marks > a.n) throw new ReadingError("marks out of range");
  await readingStatement(db, attemptId, source, marks).run();
}

/**
 * Mean generosity of her self-marking against the TEACHER, as a percentage of marks available
 * (positive = she marks herself up). Teacher readings only: the teacher is the ground truth;
 * the model's disagreements are surfaced by disagreements(), not averaged into a bias.
 * Null when fewer than MIN_CALIBRATION_SAMPLE paired attempts exist since `since`.
 */
export async function calibrationBias(
  db: D1Database,
  since: Date,
): Promise<{ meanGapPercent: number; sampleSize: number } | null> {
  const { results } = await db
    .prepare(
      `SELECT s.marks AS self, t.marks AS teacher, qa.marks_available AS avail
         FROM question_attempt qa
         JOIN mark_reading s ON s.question_attempt_id = qa.id AND s.source = 'self'
         JOIN mark_reading t ON t.question_attempt_id = qa.id AND t.source = 'teacher'
        WHERE qa.origin <> 'ai_pending' AND qa.date >= ? AND qa.marks_available > 0`,
    )
    .bind(since.toISOString())
    .all<{ self: number; teacher: number; avail: number }>();
  if (results.length < MIN_CALIBRATION_SAMPLE) return null;
  const mean = results.reduce((sum, r) => sum + ((r.self - r.teacher) / r.avail) * 100, 0) / results.length;
  return { meanGapPercent: mean, sampleSize: results.length };
}

type PairRow = {
  id: number;
  date: string;
  question_type: QuestionType;
  avail: number;
  self: number;
  source: "ai" | "teacher";
  other: number;
};

const PAIRS_SQL = `
  SELECT qa.id, qa.date, qa.question_type, qa.marks_available AS avail,
         s.marks AS self, o.source AS source, o.marks AS other
    FROM question_attempt qa
    JOIN mark_reading s ON s.question_attempt_id = qa.id AND s.source = 'self'
    JOIN mark_reading o ON o.question_attempt_id = qa.id AND o.source IN ('ai','teacher')
   WHERE qa.origin <> 'ai_pending'`;
// Already reviewed by the teacher: re-escalating it would stop the list producing NEW teacher
// readings, which are the only input to the bias figure.
const NOT_TEACHER_MARKED =
  "AND NOT EXISTS (SELECT 1 FROM mark_reading tr WHERE tr.question_attempt_id = qa.id AND tr.source = 'teacher')";

function toDisagreement(r: PairRow): Disagreement {
  return {
    attemptId: r.id,
    date: r.date,
    questionType: r.question_type,
    marksAvailable: r.avail,
    selfMarks: r.self,
    otherSource: r.source,
    otherMarks: r.other,
    gap: Math.abs(r.self - r.other),
    direction: r.self > r.other ? "generous" : "harsh",
  };
}

/** Attempts where her mark and the AI's or teacher's differ by MORE than `thresholdMarks`. Biggest gap first. */
export async function disagreements(db: D1Database, thresholdMarks: number): Promise<Disagreement[]> {
  const { results } = await db
    .prepare(`${PAIRS_SQL} AND ABS(s.marks - o.marks) > ? ORDER BY ABS(s.marks - o.marks) DESC, qa.id`)
    .bind(thresholdMarks)
    .all<PairRow>();
  return results.map(toDisagreement);
}

/**
 * The few answers worth her teacher's time this fortnight: levels-marked questions only, not
 * already teacher-marked, one entry per attempt (its largest gap), biggest gap first, then the
 * larger question, then the more recent. Hard-capped at `limit`.
 *
 * EVERY levels answer is eligible, whatever the gap (design 7.2a): levels marking is the one place
 * the tool cannot check itself, so a slot is better spent on an answer the model agreed with than
 * left empty. Ordering by gap keeps the contested ones first.
 */
export async function escalationList(db: D1Database, now: Date, limit: number): Promise<Escalation[]> {
  if (!Number.isFinite(limit) || limit < 1) return [];
  const since = new Date(now.getTime() - ESCALATION_WINDOW_DAYS * 86_400_000).toISOString();
  const { results } = await db
    .prepare(
      `${PAIRS_SQL} AND qa.question_type = 'extended_levels' AND qa.date >= ?1 AND qa.date <= ?2
          ${NOT_TEACHER_MARKED}`,
    )
    .bind(since, now.toISOString())
    .all<PairRow>();
  const best = new Map<number, Disagreement>();
  for (const r of results) {
    const d = toDisagreement(r);
    const cur = best.get(d.attemptId);
    if (!cur || d.gap > cur.gap) best.set(d.attemptId, d);
  }
  return [...best.values()]
    .sort((a, b) => b.gap - a.gap || b.marksAvailable - a.marksAvailable || (a.date < b.date ? 1 : a.date > b.date ? -1 : 0) || a.attemptId - b.attemptId)
    .slice(0, Math.floor(limit))
    .map((d) => ({ ...d, questionType: "extended_levels" as const }));
}
