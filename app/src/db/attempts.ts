// Attempt recording and the confirmation queue.
//
// THE RULE: the model never commits, it only drafts; the student confirms. An `ai_pending`
// attempt is recorded but affects NOTHING - not mastery, not coverage, not the queue -
// until confirmAttempt flips it. There is no setting that disables this, and no code path
// here accepts `ai_confirmed` as an input origin.
//
// Mechanism: mastery is only ever changed by recomputeMastery, which folds in attempt
// evidence whose attempt is origin <> 'ai_pending' and which has not been applied yet.
// confirmAttempt therefore MUST flip origin first and recompute second.

import {
  DEFAULT_RETAIN_GAP_DAYS,
  applyDecay,
  nextState,
  type Conditions,
} from "../domain/mastery";
import { PAPER2_ASSESSES_ALL, decayIntervalAt, papersFor, paperNumberOf } from "../domain/papers";
import { readingStatement } from "../domain/calibration";
import { loadExamPapers } from "./papers";
import { getMastery, saveMasteryStatement } from "./mastery";

export type QuestionType = "short" | "calculation" | "extended_levels";
export type RecordableOrigin = "manual" | "ai_pending";

export type MarkLossInput = { statementId: number; errorCategory: string };
export type StatementResult = { statementId: number; correct: boolean };

/** Wording of one mark point of a PENDING draft; removed on confirm or reject. See migration 0010. */
export type MarkPointInput = { text: string; statementId: number | null; errorCategory: string };
export type DraftMarkPoint = MarkPointInput & { idx: number };

/**
 * One published level band of a PENDING levels-marked draft; removed on confirm or reject.
 * See migration 0011 and design 7.2a. A levels answer has these INSTEAD OF mark points: never
 * both, which validate() enforces, so no code path can put one tick box per available mark in
 * front of a question whose mark scheme has no per-mark points.
 */
export type LevelInput = { level: number; marksFrom: number; marksTo: number; text: string };
export type DraftLevel = LevelInput & { idx: number };

export type AttemptInput = {
  paperId: number;
  questionNumber: string;
  /** Full ISO-8601 with time-of-day AND a timezone designator. Date-only is rejected. */
  at: string;
  conditions: Conditions;
  marksAvailable: number;
  marksAwarded: number;
  questionType: QuestionType;
  /** Never `ai_confirmed`: only confirmAttempt can produce that. */
  origin: RecordableOrigin;
  /** The capture this draft came from, if any. */
  captureId?: number;
  /** Statements the attempt bears on. Any statement also named in `losses` is forced to incorrect. */
  statements?: StatementResult[];
  /** One entry per lost mark (a 4-marker scoring 1 has up to 3). `errorCategory` is error_category.key. */
  losses?: MarkLossInput[];
  /** Only for `ai_pending` drafts: the tick list's wording, one per mark at most. */
  markPoints?: MarkPointInput[];
  /** Only for `ai_pending` drafts of `extended_levels` questions: the level picker's bands. */
  levels?: LevelInput[];
};

export type PendingAttempt = {
  id: number;
  paperId: number;
  questionNumber: string;
  at: string;
  conditions: Conditions;
  marksAvailable: number;
  marksAwarded: number;
  questionType: QuestionType;
  statements: StatementResult[];
  losses: MarkLossInput[];
  /** Mark-point wording for the tick list, in mark-scheme order. Present only while pending. */
  markPoints: DraftMarkPoint[];
  /** Level bands for the level picker, in order. Present only while pending, and only for levels answers. */
  levels: DraftLevel[];
};

// Re-exported so existing importers keep working; the definitions live in the domain layer.
export { PAPER2_ASSESSES_ALL, paperNumberOf };

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

const CONDITIONS = ["closed_timed", "closed_untimed", "timed", "open"];
const QUESTION_TYPES = ["short", "calculation", "extended_levels"];
// Time-of-day AND zone are mandatory. Date-only collapses a whole day to one instant and an
// offsetless string is parsed in whatever zone the runtime happens to have.
export const FULL_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
/**
 * Enough slack for a clock a few hours off, not enough to log next week's paper. THE SINGLE
 * SOURCE: routes/captures.ts imports it rather than keeping its own copy.
 *
 * WHY AN ATTEMPT MAY NOT BE FUTURE-DATED. A future `lastTimedCorrectAt` makes applyDecay compute
 * a NEGATIVE elapsed, which is finite and below any interval, so the row reads "fresh" for ever:
 * `retained` that can never decay, with nothing to surface it. A self-test dated +365 days used
 * to be accepted here while the capture route already refused one, so the bound lives in
 * validate(), which every attempt shape goes through (manual, self-test, AI draft, confirm).
 */
export const FUTURE_SLACK_MS = 12 * 60 * 60 * 1000;

function validate(input: AttemptInput): AttemptInput {
  const bad = (m: string): never => {
    throw new ValidationError(m);
  };
  if (!Number.isInteger(input.paperId)) bad("paperId must be an integer");
  if (typeof input.questionNumber !== "string" || input.questionNumber === "") bad("questionNumber required");
  if (typeof input.at !== "string" || !FULL_ISO.test(input.at) || Number.isNaN(Date.parse(input.at))) {
    bad("at must be a full ISO timestamp with time of day and timezone, e.g. 2027-03-01T09:30:00Z");
  }
  if (Date.parse(input.at) > Date.now() + FUTURE_SLACK_MS) {
    bad("at is in the future: you cannot record an answer you have not written yet");
  }
  if (!CONDITIONS.includes(input.conditions)) bad("invalid conditions");
  if (!QUESTION_TYPES.includes(input.questionType)) bad("invalid questionType");
  if (input.origin !== "manual" && input.origin !== "ai_pending") bad("origin must be manual or ai_pending");
  if (input.captureId !== undefined && !Number.isInteger(input.captureId)) bad("captureId must be an integer");
  const { marksAvailable: a, marksAwarded: w } = input;
  if (!Number.isInteger(a) || !Number.isInteger(w) || a < 0 || w < 0 || w > a) bad("marks out of range");
  const losses = input.losses ?? [];
  if (losses.length > a - w) bad("more mark_loss entries than marks lost");
  for (const l of losses) {
    if (!Number.isInteger(l.statementId) || typeof l.errorCategory !== "string") bad("invalid loss");
  }
  for (const s of input.statements ?? []) {
    if (!Number.isInteger(s.statementId) || typeof s.correct !== "boolean") bad("invalid statement result");
  }
  const points = input.markPoints ?? [];
  if (points.length > 0 && input.origin !== "ai_pending") bad("markPoints belong to AI drafts only");
  if (points.length > a) bad("more markPoints than marks available");
  for (const p of points) {
    if (typeof p.text !== "string" || p.text.length > 400) bad("invalid markPoint text");
    if (p.statementId !== null && !Number.isInteger(p.statementId)) bad("invalid markPoint statement");
    if (typeof p.errorCategory !== "string") bad("invalid markPoint category");
  }
  // Design 7.2a, enforced at the boundary and not only in the view: a levels-marked answer has
  // level descriptors, never a per-mark tick list, because its mark scheme has no per-mark points.
  const levels = input.levels ?? [];
  if (input.questionType === "extended_levels") {
    if (points.length > 0) bad("a levels-marked answer has level descriptors, never per-mark points");
  } else if (levels.length > 0) {
    bad("level descriptors belong to extended_levels answers only");
  }
  if (levels.length > 0 && input.origin !== "ai_pending") bad("levels belong to AI drafts only");
  for (const l of levels) {
    if (typeof l.text !== "string" || l.text.length > 400) bad("invalid level text");
    if (!Number.isInteger(l.level) || !Number.isInteger(l.marksFrom) || !Number.isInteger(l.marksTo)) bad("invalid level band");
    if (l.marksFrom < 0 || l.marksTo < l.marksFrom || l.marksTo > a) bad("level band out of range");
  }
  return { ...input, at: new Date(input.at).toISOString() };
}

/** Merge explicit statement results with loss statements. A lost mark on a statement means it was NOT answered correctly: incorrect wins. */
function mergedStatements(input: AttemptInput): StatementResult[] {
  const m = new Map<number, boolean>();
  for (const s of input.statements ?? []) m.set(s.statementId, (m.get(s.statementId) ?? true) && s.correct);
  for (const l of input.losses ?? []) m.set(l.statementId, false);
  return [...m].map(([statementId, correct]) => ({ statementId, correct }));
}

async function resolveQuestion(db: D1Database, input: AttemptInput): Promise<number> {
  const paper = await db.prepare("SELECT id, series FROM paper WHERE id = ?").bind(input.paperId).first<{ id: number; series: string }>();
  if (!paper) throw new ValidationError(`unknown paper ${input.paperId}`);
  // The last way a self-test could be laundered into timed evidence. `recordSelfTest` refuses
  // `closed_timed` (SELF_TEST_CONDITIONS), but a FULL-attempt POST naming the synthetic paper by
  // id took the same conditions straight through: posted twice, a gap apart, it reached
  // `retained` with no upload, no mark scheme and no clock. Only `closed_timed` can certify
  // `retained` (domain/mastery.ts), and nothing self-declared may ever reach it.
  //
  // This is the SELF-TEST PAPER only, not manual `closed_timed` in general: a paper she sat and
  // logged is §7.3's intended input and the calibration tests' own representation of a real
  // timed paper. Every other `paper` row is created by a capture (routes/capture.ts), and an
  // unknown paperId is already refused above, so nothing honest is behind this series.
  if (paper.series === SELF_TEST_SERIES && input.conditions === "closed_timed") {
    throw new ValidationError(
      "a self-test cannot be closed_timed: only a timed paper you sat and uploaded can count towards retained",
    );
  }
  const q = await db
    .prepare("SELECT id FROM question WHERE paper_id = ? AND number = ?")
    .bind(input.paperId, input.questionNumber)
    .first<{ id: number }>();
  if (q) return q.id;
  const ins = await db
    .prepare("INSERT INTO question (paper_id, number, max_marks) VALUES (?, ?, ?)")
    .bind(input.paperId, input.questionNumber, input.marksAvailable)
    .run();
  return ins.meta.last_row_id;
}

const PENDING_GUARD = "EXISTS (SELECT 1 FROM question_attempt WHERE id = ?1 AND origin = 'ai_pending')";

/**
 * Child-row inserts. With `guardPending`, every insert is conditional on the attempt STILL
 * being ai_pending at execution time, so a request that lost a race (or a double-click)
 * writes nothing at all.
 */
async function childStatements(
  db: D1Database,
  attemptId: number,
  input: AttemptInput,
  guardPending = false,
): Promise<D1PreparedStatement[]> {
  const out: D1PreparedStatement[] = [];
  for (const s of mergedStatements(input)) {
    out.push(
      db
        .prepare(
          guardPending
            ? `INSERT INTO attempt_statement (question_attempt_id, statement_id, correct, applied)
               SELECT ?1, ?2, ?3, 0 WHERE ${PENDING_GUARD}`
            : "INSERT INTO attempt_statement (question_attempt_id, statement_id, correct, applied) VALUES (?1, ?2, ?3, 0)",
        )
        .bind(attemptId, s.statementId, s.correct ? 1 : 0),
    );
  }
  for (const l of input.losses ?? []) {
    const cat = await db.prepare("SELECT id FROM error_category WHERE key = ?").bind(l.errorCategory).first<{ id: number }>();
    if (!cat) throw new ValidationError(`unknown error category ${l.errorCategory}`);
    out.push(
      db
        .prepare(
          guardPending
            ? `INSERT INTO mark_loss (question_attempt_id, statement_id, error_category_id)
               SELECT ?1, ?2, ?3 WHERE ${PENDING_GUARD}`
            : "INSERT INTO mark_loss (question_attempt_id, statement_id, error_category_id) VALUES (?1, ?2, ?3)",
        )
        .bind(attemptId, l.statementId, cat.id),
    );
  }
  return out;
}

/**
 * The Today screen's own record control (spec 7.3a).
 *
 * WHY A SYNTHETIC PAPER, not a nullable `paper_id`: a self-test is not tied to a real paper,
 * and `recordAttempt` needs a paper and a question number. Of the two routes the spec allows,
 * one synthetic paper per subject keeps every existing read intact - `/api/answers`,
 * calibration's pair query and the coverage reads all JOIN question -> paper - where making
 * `paper_id` nullable would need a table rebuild in D1 and would turn each of those joins into
 * an outer join that could silently drop or duplicate rows. The series is SELF_TEST_SERIES, so
 * self-tests are identifiable (and excluded from the teacher-mark list, where a 1-mark
 * self-test would only push real answers off the page).
 *
 * The question number is the statement's own code, so repeated self-tests on one statement
 * accumulate as attempts on one question rather than inventing a question each time.
 */
export const SELF_TEST_SERIES = "self-test";
/**
 * Conditions a self-test may claim (spec 7.3a names exactly these two: `closed_untimed`, and
 * `timed` for a drill).
 *
 * `closed_timed` IS NOT HERE, and this list is the boundary, not a view preference. A self-test
 * is a button press: there is no script, no mark scheme and no clock behind it. `closed_timed` is
 * the one condition that can certify `retained` (domain/mastery.ts), so allowing it here made two
 * button presses a week apart enough to tell her a topic was exam-ready. §7.3's "scheduled paper"
 * row reaches the database the only way it honestly can: she sits the paper under time and uploads
 * the script, and the diagnosis records it (routes/capture.ts). Nothing self-declared may ever
 * reach `retained`; test/e2e.test.ts asserts no sequence of self-tests can.
 */
const SELF_TEST_CONDITIONS: Conditions[] = ["closed_untimed", "timed"];

export type SelfTestInput = {
  statementId: number;
  correct: boolean;
  /**
   * Defaults to closed_untimed: the condition most of her work happens under (spec 7.3).
   * `closed_timed` is refused outright - see SELF_TEST_CONDITIONS.
   */
  conditions?: Conditions;
  /** Full ISO; defaults to now. Never in the future: validate() bounds it. */
  at?: string;
};

export async function recordSelfTest(db: D1Database, input: SelfTestInput): Promise<number> {
  if (!Number.isInteger(input.statementId)) throw new ValidationError("statementId must be an integer");
  if (typeof input.correct !== "boolean") throw new ValidationError("correct must be true or false");
  const conditions = input.conditions ?? "closed_untimed";
  if (!SELF_TEST_CONDITIONS.includes(conditions)) {
    throw new ValidationError(
      conditions === "closed_timed"
        ? "a self-test cannot be closed_timed: only a timed paper you sat and uploaded can count towards retained"
        : "invalid conditions for a self-test",
    );
  }
  const st = await db
    .prepare("SELECT subject, code FROM spec_statement WHERE id = ? AND active = 1")
    .bind(input.statementId)
    .first<{ subject: string; code: string }>();
  if (!st) throw new ValidationError(`unknown statement ${input.statementId}`);
  const paperId = await findOrCreateSelfTestPaper(db, st.subject);
  return recordAttempt(db, {
    paperId,
    questionNumber: st.code,
    at: input.at ?? new Date().toISOString(),
    conditions,
    // One statement, one mark: the attempt records whether she got it, nothing more. No mark
    // scheme exists for a self-test, so there is no loss to attribute and no error category
    // to invent: a wrong self-test is `attempted`, never a cluster.
    marksAvailable: 1,
    marksAwarded: input.correct ? 1 : 0,
    questionType: "short",
    origin: "manual",
    statements: [{ statementId: input.statementId, correct: input.correct }],
  });
}

async function findOrCreateSelfTestPaper(db: D1Database, subject: string): Promise<number> {
  const code = `SELF/${subject}`;
  const hit = await db
    .prepare("SELECT id FROM paper WHERE subject = ? AND series = ? AND paper_code = ?")
    .bind(subject, SELF_TEST_SERIES, code)
    .first<{ id: number }>();
  if (hit) return hit.id;
  const ins = await db
    .prepare("INSERT INTO paper (subject, series, paper_code) VALUES (?, ?, ?)")
    .bind(subject, SELF_TEST_SERIES, code)
    .run();
  return ins.meta.last_row_id;
}

export async function recordAttempt(db: D1Database, raw: AttemptInput): Promise<number> {
  const input = validate(raw);
  const questionId = await resolveQuestion(db, input);
  // Resolve everything fallible BEFORE the parent insert so a bad category leaves nothing behind.
  const ins = await db
    .prepare(
      `INSERT INTO question_attempt (question_id, date, conditions, marks_available, marks_awarded, question_type, origin, capture_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(questionId, input.at, input.conditions, input.marksAvailable, input.marksAwarded, input.questionType, input.origin, input.captureId ?? null)
    .run();
  const id = ins.meta.last_row_id;
  try {
    const kids = await childStatements(db, id, input);
    for (const [idx, p] of (input.markPoints ?? []).entries()) {
      const cat = await db.prepare("SELECT id FROM error_category WHERE key = ?").bind(p.errorCategory).first<{ id: number }>();
      if (!cat) throw new ValidationError(`unknown error category ${p.errorCategory}`);
      kids.push(
        db.prepare("INSERT INTO draft_mark_point (question_attempt_id, idx, text, statement_id, error_category_id) VALUES (?, ?, ?, ?, ?)").bind(id, idx, p.text, p.statementId, cat.id),
      );
    }
    for (const [idx, l] of (input.levels ?? []).entries()) {
      kids.push(
        db.prepare("INSERT INTO draft_level (question_attempt_id, idx, level, marks_from, marks_to, text) VALUES (?, ?, ?, ?, ?, ?)").bind(id, idx, l.level, l.marksFrom, l.marksTo, l.text),
      );
    }
    // Her own mark, kept as a reading so calibration can compare it with the model's and the
    // teacher's. In the same batch as the children so the rollback below covers it.
    if (input.origin === "manual") kids.push(readingStatement(db, id, "self", input.marksAwarded));
    if (kids.length) await db.batch(kids);
  } catch (e) {
    await db.batch([
      db.prepare("DELETE FROM draft_level WHERE question_attempt_id = ?").bind(id),
      db.prepare("DELETE FROM draft_mark_point WHERE question_attempt_id = ?").bind(id),
      db.prepare("DELETE FROM mark_reading WHERE question_attempt_id = ?").bind(id),
      db.prepare("DELETE FROM mark_loss WHERE question_attempt_id = ?").bind(id),
      db.prepare("DELETE FROM attempt_statement WHERE question_attempt_id = ?").bind(id),
      db.prepare("DELETE FROM question_attempt WHERE id = ?").bind(id),
    ]);
    throw e;
  }
  // A pending draft stops here: it is recorded and affects nothing.
  if (input.origin === "manual") {
    await recomputeMastery(db, mergedStatements(input).map((s) => s.statementId));
  }
  return id;
}

async function loadAttempt(db: D1Database, id: number): Promise<(PendingAttempt & { origin: string }) | null> {
  const a = await db
    .prepare(
      `SELECT qa.id, qa.date, qa.conditions, qa.marks_available, qa.marks_awarded, qa.question_type, qa.origin,
              q.paper_id, q.number
         FROM question_attempt qa JOIN question q ON q.id = qa.question_id WHERE qa.id = ?`,
    )
    .bind(id)
    .first<Record<string, any>>();
  if (!a) return null;
  const st = await db
    .prepare("SELECT statement_id, correct FROM attempt_statement WHERE question_attempt_id = ? ORDER BY statement_id")
    .bind(id)
    .all<{ statement_id: number; correct: number }>();
  const ls = await db
    .prepare(
      `SELECT ml.statement_id, ec.key FROM mark_loss ml JOIN error_category ec ON ec.id = ml.error_category_id
        WHERE ml.question_attempt_id = ? ORDER BY ml.id`,
    )
    .bind(id)
    .all<{ statement_id: number; key: string }>();
  const mp = await db
    .prepare(
      `SELECT d.idx, d.text, d.statement_id, ec.key FROM draft_mark_point d LEFT JOIN error_category ec ON ec.id = d.error_category_id
        WHERE d.question_attempt_id = ? ORDER BY d.idx`,
    )
    .bind(id)
    .all<{ idx: number; text: string; statement_id: number | null; key: string | null }>();
  const lv = await db
    .prepare("SELECT idx, level, marks_from, marks_to, text FROM draft_level WHERE question_attempt_id = ? ORDER BY idx")
    .bind(id)
    .all<{ idx: number; level: number; marks_from: number; marks_to: number; text: string }>();
  return {
    id: a.id,
    origin: a.origin,
    paperId: a.paper_id,
    questionNumber: a.number,
    at: a.date,
    conditions: a.conditions,
    marksAvailable: a.marks_available,
    marksAwarded: a.marks_awarded,
    questionType: a.question_type,
    statements: st.results.map((r) => ({ statementId: r.statement_id, correct: r.correct === 1 })),
    losses: ls.results.map((r) => ({ statementId: r.statement_id, errorCategory: r.key })),
    markPoints: mp.results.map((r) => ({ idx: r.idx, text: r.text, statementId: r.statement_id, errorCategory: r.key ?? "" })),
    levels: lv.results.map((r) => ({ idx: r.idx, level: r.level, marksFrom: r.marks_from, marksTo: r.marks_to, text: r.text })),
  };
}

/** The confirmation queue: AI drafts awaiting the student. Pending rows only, oldest first. */
export async function listPending(db: D1Database): Promise<PendingAttempt[]> {
  const { results } = await db
    .prepare("SELECT id FROM question_attempt WHERE origin = 'ai_pending' ORDER BY id")
    .all<{ id: number }>();
  const out: PendingAttempt[] = [];
  for (const r of results) {
    const a = await loadAttempt(db, r.id);
    if (a) {
      const { origin: _o, ...rest } = a;
      out.push(rest);
    }
  }
  return out;
}

/**
 * The student's act of confirming. Optional edits are applied to the draft first (the
 * student may correct the model), then origin is flipped ai_pending -> ai_confirmed, and
 * ONLY THEN is mastery recomputed. Reversing the last two would apply nothing, because
 * recomputeMastery ignores pending rows.
 */
export async function confirmAttempt(db: D1Database, id: number, edits: Partial<AttemptInput> = {}): Promise<void> {
  if ("origin" in edits && edits.origin !== undefined) throw new ValidationError("origin cannot be edited");
  const cur = await loadAttempt(db, id);
  if (!cur || cur.origin !== "ai_pending") throw new ValidationError(`attempt ${id} is not a pending draft (already confirmed, manual, or unknown)`);

  const { id: _id, origin: _origin, markPoints: _points, levels: _levels, ...base } = cur;
  // Design 7.2a AT THE BOUNDARY, not only in the view. A levels answer's statement evidence must
  // come from the confirming act; it is never inherited from the draft. The draft's rows record
  // only which statements the answer touched (routes/capture.ts attribution), and their `correct`
  // is not a judgement anything can make: a levels mark scheme names no per-mark points, so
  // nothing says WHICH statement a missing mark belongs to. Applied verbatim they asserted a
  // FAILURE, which db/mastery.ts reads as strong closed-book evidence - demoting a `retained`
  // statement to `attempted`, clearing lastTimedCorrectAt and stamping lastFailureAt, which voids
  // correct answers at the same instant elsewhere in that paper. A 9-of-16 is not a failed
  // attempt. The browser always sends buildLevelConfirmEdits (top band credits, any band below
  // abstains), but `POST /api/pending/:id/confirm` with no edits is a supported shape and reached
  // the draft's own attribution; so the rule lives here, where every confirm goes through.
  // `levels` is read from what the draft IS (cur), never from a merged questionType edit: relabelling
  // a levels draft as `short` does not turn the model's unattributable `correct: false` into a
  // judgement, so it must not reopen the hole. (Chosen over refusing the relabel: it stays a
  // legal correction, and explicit statements/losses in the same edit still apply.)
  const levels = cur.questionType === "extended_levels";
  const abstained = {
    ...(levels && edits.statements === undefined ? { statements: [] } : {}),
    ...(levels && edits.losses === undefined ? { losses: [] } : {}),
  };
  const merged = validate({ ...base, ...edits, ...abstained, origin: "ai_pending" });
  const questionId = await resolveQuestion(db, merged);
  const kids = await childStatements(db, id, merged, true);

  // One transaction. Every statement before the flip is conditional on the attempt STILL
  // being ai_pending, and the flip is last, so a request that lost a race (double-click,
  // client retry) rewrites nothing and is rejected below. Children are never touched on a
  // rejected request.
  const guard = "EXISTS (SELECT 1 FROM question_attempt WHERE id = ?1 AND origin = 'ai_pending')";
  const results = await db.batch([
    db.prepare(`DELETE FROM mark_loss WHERE question_attempt_id = ?1 AND ${guard}`).bind(id),
    db.prepare(`DELETE FROM attempt_statement WHERE question_attempt_id = ?1 AND ${guard}`).bind(id),
    // The wording was for her marking session only; it goes the moment she confirms.
    db.prepare(`DELETE FROM draft_mark_point WHERE question_attempt_id = ?1 AND ${guard}`).bind(id),
    db.prepare(`DELETE FROM draft_level WHERE question_attempt_id = ?1 AND ${guard}`).bind(id),
    db
      .prepare(
        `UPDATE question_attempt SET question_id = ?2, date = ?3, conditions = ?4, marks_available = ?5,
                marks_awarded = ?6, question_type = ?7 WHERE id = ?1 AND origin = 'ai_pending'`,
      )
      .bind(id, questionId, merged.at, merged.conditions, merged.marksAvailable, merged.marksAwarded, merged.questionType),
    ...kids,
    // The model's draft mark and the student's confirmed mark, side by side. `self` is hers
    // (after any edit); `ai` is what the model said. Only the self mark is the attempt's mark.
    readingStatement(db, id, "ai", cur.marksAwarded, true),
    readingStatement(db, id, "self", merged.marksAwarded, true),
    db.prepare("UPDATE question_attempt SET origin = 'ai_confirmed' WHERE id = ? AND origin = 'ai_pending'").bind(id),
  ]);
  if (results[results.length - 1].meta.changes !== 1) {
    throw new ValidationError(`attempt ${id} was confirmed by a concurrent request; nothing was written`);
  }

  await recomputeMastery(db, mergedStatements(merged).map((s) => s.statementId));
}

/**
 * The student's other act: throwing away a bad AI draft. Only an `ai_pending` attempt can be
 * rejected; a confirmed or manual attempt is evidence and is never deletable here. Every delete
 * is conditional on the attempt STILL being pending and the parent row goes last, so a request
 * that lost a race to confirmAttempt removes nothing. Mastery is untouched: a draft never
 * reached it.
 */
export async function rejectAttempt(db: D1Database, id: number): Promise<void> {
  const guard = "EXISTS (SELECT 1 FROM question_attempt WHERE id = ?1 AND origin = 'ai_pending')";
  const results = await db.batch([
    db.prepare(`DELETE FROM mark_reading WHERE question_attempt_id = ?1 AND ${guard}`).bind(id),
    db.prepare(`DELETE FROM draft_mark_point WHERE question_attempt_id = ?1 AND ${guard}`).bind(id),
    db.prepare(`DELETE FROM draft_level WHERE question_attempt_id = ?1 AND ${guard}`).bind(id),
    db.prepare(`DELETE FROM mark_loss WHERE question_attempt_id = ?1 AND ${guard}`).bind(id),
    db.prepare(`DELETE FROM attempt_statement WHERE question_attempt_id = ?1 AND ${guard}`).bind(id),
    db.prepare("DELETE FROM question_attempt WHERE id = ? AND origin = 'ai_pending'").bind(id),
  ]);
  if (results[results.length - 1].meta.changes !== 1) {
    throw new ValidationError(`attempt ${id} is not a pending draft (already confirmed, manual, or unknown)`);
  }
}

/**
 * Fold not-yet-applied evidence from NON-PENDING attempts into mastery, in the order the
 * attempts were logged (id order - the order nextState's lateness rules are defined over).
 * Incremental rather than a replay from scratch: a replay would skip decay events that
 * happened between attempts and could certify `retained` where the live history had decayed.
 * Idempotent: applied evidence is marked and never folded twice.
 */
export async function recomputeMastery(db: D1Database, statementIds: number[]): Promise<void> {
  // Same interval derivation as the scheduler (its ORDERING CONTRACT): only the papers that
  // actually ASSESS this statement, resolved through assessingPapers, never every paper in
  // the table (a Physics statement must not decay against a Computer Science date).
  const exams = await loadExamPapers(db);
  const intervalFor = async (statementId: number): Promise<(at: Date) => number> => {
    const st = await db
      .prepare("SELECT subject, assessed_on_paper_1 AS p1 FROM spec_statement WHERE id = ?")
      .bind(statementId)
      .first<{ subject: string; p1: number }>();
    const papers = st ? papersFor({ subject: st.subject, assessedOnPaper1: st.p1 === 1 }, exams) : [];
    return (at) => decayIntervalAt(papers, at);
  };
  for (const statementId of new Set(statementIds)) {
    const intervalAt = await intervalFor(statementId);
    const { results } = await db
      .prepare(
        `SELECT s.question_attempt_id AS attempt_id, s.correct, qa.date, qa.conditions
           FROM attempt_statement s JOIN question_attempt qa ON qa.id = s.question_attempt_id
          WHERE s.statement_id = ? AND s.applied = 0 AND qa.origin <> 'ai_pending'
          ORDER BY qa.id`,
      )
      .bind(statementId)
      .all<{ attempt_id: number; correct: number; date: string; conditions: Conditions }>();
    if (results.length === 0) continue;

    let row = await getMastery(db, statementId);
    for (const r of results) {
      const at = new Date(r.date);
      // Decay BETWEEN folds. Back-to-back folding would bridge a gap longer than the decay
      // interval and let a stale timed anchor plus one new paper certify `retained`.
      row = applyDecay(row, at, intervalAt(at));
      row = nextState(row, { conditions: r.conditions, correct: r.correct === 1, at }, DEFAULT_RETAIN_GAP_DAYS);
    }
    await db.batch([
      saveMasteryStatement(db, row),
      ...results.map((r) =>
        db.prepare("UPDATE attempt_statement SET applied = 1 WHERE question_attempt_id = ? AND statement_id = ?").bind(r.attempt_id, statementId),
      ),
    ]);
  }
}

/** Recent error-category keys per statement, for scheduler input. Pending drafts are excluded. */
export async function recentErrors(db: D1Database, statementIds: number[], limit = 10): Promise<Map<number, string[]>> {
  const out = new Map<number, string[]>();
  for (const sid of new Set(statementIds)) {
    const { results } = await db
      .prepare(
        `SELECT ec.key FROM mark_loss ml
           JOIN question_attempt qa ON qa.id = ml.question_attempt_id
           JOIN error_category ec ON ec.id = ml.error_category_id
          WHERE ml.statement_id = ? AND qa.origin <> 'ai_pending'
          ORDER BY qa.date DESC, ml.id DESC LIMIT ?`,
      )
      .bind(sid, limit)
      .all<{ key: string }>();
    out.set(sid, results.map((r) => r.key));
  }
  return out;
}
