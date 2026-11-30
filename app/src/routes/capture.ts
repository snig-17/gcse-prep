// Capture pipeline: uploaded GoodNotes export (R2) -> whole-paper diagnosis -> PENDING drafts.
//
// Rules this module owns:
//  - Everything written here is origin 'ai_pending'. The student confirms; nothing here reaches
//    mastery, coverage or the scheduler.
//  - Exam question text and mark-scheme text exist only in the request to Claude. They are held
//    in local variables and never written to D1 or R2. The model's free-text `explanation` is
//    dropped too, because it may quote the question or scheme.
//  - If anything fails after the claim, the capture is marked 'failed' and the uploaded file is
//    left in R2, so she never has to re-upload because our side broke.
import { diagnosePaper, type DiagnosisResult, type MarkingEnv, type QuestionDiagnosis } from "../marking/claude";
import type { SpecStatement } from "../marking/schema";
import { recordAttempt, ValidationError, type AttemptInput } from "../db/attempts";
import { seedErrorCategories } from "../../seed/seed";

export type CaptureEnv = MarkingEnv & { DB: D1Database; SCRIPTS: R2Bucket };

/**
 * What the upload cannot tell us. Supplied per call by the caller (Task 12's UI) and held only
 * in memory. `markSchemeText` is the paper's mark scheme and is NEVER persisted.
 */
export type CaptureRequest = {
  /** exam_paper.paper_code, e.g. "J277/01". Identifies the paper, its subject and its max_marks. */
  paperCode: string;
  /** Which sitting the past paper is from, e.g. "2024-06". */
  series: string;
  markSchemeText: string;
  /** How she sat it. Defaults to closed_untimed, where most of her work happens. She can edit at confirm. */
  conditions?: AttemptInput["conditions"];
};

export type CaptureDeps = {
  /**
   * Turns the uploaded PDF into page images (base64 or data: URLs) for the model. A Worker cannot
   * rasterise a PDF itself, so this is injected. No default exists: see the task report.
   */
  renderPages: (pdf: ArrayBuffer) => Promise<string[]>;
  /** Clock, injectable for tests. */
  now?: () => Date;
};

export type CaptureResult = {
  pendingIds: number[];
  /** Present when the diagnosed marks did not sum to exam_paper.max_marks: a question was probably omitted. */
  totalMarksMismatch?: { expected: number; actual: number };
  /** Question numbers the model could not map to any spec statement. */
  unmappedQuestions: string[];
};

const QUESTION_NUMBER = /^[A-Za-z0-9().\- ]{1,12}$/;

export class CaptureError extends Error {}

export async function processCapture(
  env: CaptureEnv,
  captureId: number,
  request: CaptureRequest,
  deps: CaptureDeps,
): Promise<CaptureResult> {
  const db = env.DB;
  const cap = await db.prepare("SELECT id, r2_key FROM capture WHERE id = ?").bind(captureId).first<{ id: number; r2_key: string }>();
  if (!cap) throw new CaptureError(`unknown capture ${captureId}`);

  // Atomic claim. A second run on a drafted or in-flight capture would record every question twice.
  const claim = await db
    .prepare("UPDATE capture SET status = 'processing' WHERE id = ? AND status IN ('pending', 'failed')")
    .bind(captureId)
    .run();
  if (claim.meta.changes !== 1) throw new CaptureError(`capture ${captureId} is already being processed or has been drafted`);

  const pendingIds: number[] = [];
  try {
    const result = await run(env, cap.r2_key, request, deps, pendingIds);
    await db.prepare("UPDATE capture SET status = 'drafted' WHERE id = ?").bind(captureId).run();
    return result;
  } catch (e) {
    // Leave nothing half-recorded: a retry would otherwise duplicate the questions that did land.
    await discard(db, pendingIds).catch(() => {});
    await db.prepare("UPDATE capture SET status = 'failed' WHERE id = ?").bind(captureId).run();
    throw e; // the R2 object is deliberately untouched
  }
}

async function run(env: CaptureEnv, r2Key: string, req: CaptureRequest, deps: CaptureDeps, pendingIds: number[]): Promise<CaptureResult> {
  const db = env.DB;
  // recordAttempt rejects unknown error categories, so every loss would throw on an unseeded DB.
  // Idempotent upsert from the same constant the prompt uses.
  await seedErrorCategories(db);

  const exam = await db
    .prepare("SELECT subject, max_marks FROM exam_paper WHERE paper_code = ?")
    .bind(req.paperCode)
    .first<{ subject: string; max_marks: number }>();
  if (!exam) throw new ValidationError(`unknown exam paper ${req.paperCode}`);

  const { results: rows } = await db
    .prepare("SELECT id, code, text, topic_path, guidance FROM spec_statement WHERE subject = ? AND active = 1")
    .bind(exam.subject)
    .all<{ id: number; code: string; text: string; topic_path: string; guidance: string | null }>();
  const statements: SpecStatement[] = rows.map((r) => ({ code: r.code, text: r.text, topicPath: r.topic_path, guidance: r.guidance }));
  const idByCode = new Map(rows.map((r) => [r.code, r.id]));

  const obj = await env.SCRIPTS.get(r2Key);
  if (!obj) throw new CaptureError(`uploaded file ${r2Key} is missing from R2`);
  const scriptImages = await deps.renderPages(await obj.arrayBuffer());

  const diagnosis: DiagnosisResult = await diagnosePaper(env, {
    subject: exam.subject,
    paperRef: `${req.paperCode} ${req.series}`,
    scriptImages,
    markSchemeText: req.markSchemeText,
    expectedTotalMarks: exam.max_marks,
    statements,
  });

  const paperId = await findOrCreatePaper(db, exam.subject, req.series, req.paperCode);
  // One instant for the whole paper, full ISO with time of day: the state machine relies on it.
  const at = (deps.now?.() ?? new Date()).toISOString();

  // The number is model output and IS persisted (question.number). Cap it so it cannot carry prose.
  for (const q of diagnosis.questions) {
    if (!QUESTION_NUMBER.test(q.number)) throw new CaptureError(`implausible question number (${q.number.length} chars); refusing to store it`);
  }
  for (const q of diagnosis.questions) {
    pendingIds.push(
      await recordAttempt(db, {
        paperId,
        questionNumber: q.number,
        at,
        conditions: req.conditions ?? "closed_untimed",
        marksAvailable: q.marksAvailable,
        marksAwarded: q.marksAwarded,
        questionType: q.questionType,
        origin: "ai_pending",
        ...attribution(q, idByCode),
      }),
    );
  }

  return {
    pendingIds,
    ...(diagnosis.totalMarksMismatch ? { totalMarksMismatch: diagnosis.totalMarksMismatch } : {}),
    unmappedQuestions: diagnosis.questions.filter((q) => q.unmapped).map((q) => q.number),
  };
}

function attribution(q: QuestionDiagnosis, idByCode: Map<string, number>): Pick<AttemptInput, "statements" | "losses"> {
  const lost = q.marksAvailable - q.marksAwarded;
  // recordAttempt allows at most one loss per lost mark; the model can over-report.
  const losses = q.losses.slice(0, lost).map((l) => ({ statementId: idByCode.get(l.statementCode)!, errorCategory: l.errorCategory }));
  const lossIds = new Set(losses.map((l) => l.statementId));
  // Marks were lost but no loss names a statement: we cannot say which one, so we do not
  // credit any of them. A pending draft the student can correct beats an inflated one.
  const unattributed = lost > 0 && losses.length === 0;
  const statements = q.statementCodes.map((c) => {
    const statementId = idByCode.get(c)!;
    return { statementId, correct: !unattributed && !lossIds.has(statementId) };
  });
  return { statements, losses };
}

async function findOrCreatePaper(db: D1Database, subject: string, series: string, paperCode: string): Promise<number> {
  const hit = await db
    .prepare("SELECT id FROM paper WHERE subject = ? AND series = ? AND paper_code = ?")
    .bind(subject, series, paperCode)
    .first<{ id: number }>();
  if (hit) return hit.id;
  const ins = await db.prepare("INSERT INTO paper (subject, series, paper_code) VALUES (?, ?, ?)").bind(subject, series, paperCode).run();
  return ins.meta.last_row_id;
}

async function discard(db: D1Database, ids: number[]): Promise<void> {
  // Only ever rows this run created, and only while still pending.
  const stmts = ids.flatMap((id) => [
    db.prepare("DELETE FROM mark_loss WHERE question_attempt_id = ?1 AND EXISTS (SELECT 1 FROM question_attempt WHERE id = ?1 AND origin = 'ai_pending')").bind(id),
    db.prepare("DELETE FROM attempt_statement WHERE question_attempt_id = ?1 AND EXISTS (SELECT 1 FROM question_attempt WHERE id = ?1 AND origin = 'ai_pending')").bind(id),
    db.prepare("DELETE FROM question_attempt WHERE id = ? AND origin = 'ai_pending'").bind(id),
  ]);
  if (stmts.length) await db.batch(stmts);
}
