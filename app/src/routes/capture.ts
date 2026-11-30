// Capture pipeline: uploaded GoodNotes export (R2) -> whole-paper diagnosis -> PENDING drafts.
//
// Rules this module owns:
//  - Everything written here is origin 'ai_pending'. The student confirms; nothing here reaches
//    mastery, coverage or the scheduler.
//  - Exam question text and mark-scheme text exist only in the request to Claude. They are held
//    in local variables and never written to D1 or R2. The model is not even asked for free text.
//  - If anything fails after the claim, the capture is marked 'failed' and the uploaded file is
//    left in R2, so she never has to re-upload because our side broke.
import { diagnosePaper, type DiagnosisResult, type MarkingEnv, type QuestionDiagnosis } from "../marking/claude";
import type { SpecStatement } from "../marking/schema";
import { recordAttempt, ValidationError, type AttemptInput } from "../db/attempts";
import { seedErrorCategories } from "../../seed/seed";
import { MAX_PDF_BYTES } from "./upload";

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
  /** Clock, injectable for tests. */
  now?: () => Date;
  /** A 'processing' capture older than this is presumed dead and can be reclaimed. Default 20 minutes. */
  processingTtlMs?: number;
};

const DEFAULT_TTL_MS = 20 * 60 * 1000;

export type CaptureResult = {
  pendingIds: number[];
  /** Present when the diagnosed marks did not sum to exam_paper.max_marks: a question was probably omitted. */
  totalMarksMismatch?: { expected: number; actual: number };
  /** Question numbers the model could not map to any spec statement. */
  unmappedQuestions: string[];
};

// Real shape only: 1, 1a, 1(a), 12 (b)(ii), 3.2a. At most three letters of suffix, so it cannot carry prose.
const QUESTION_NUMBER = /^\d{1,3}(?:[ .]?\(?(?:[a-z]|ix|iv|v?i{1,3}|x|v)\)?){0,3}$/i;

/** Base64 without the call-stack limit of String.fromCharCode(...bytes). */
function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export class CaptureError extends Error {}

export async function processCapture(
  env: CaptureEnv,
  captureId: number,
  request: CaptureRequest,
  deps: CaptureDeps = {},
): Promise<CaptureResult> {
  const db = env.DB;
  const now = deps.now?.() ?? new Date();
  const cap = await db.prepare("SELECT id, r2_key FROM capture WHERE id = ?").bind(captureId).first<{ id: number; r2_key: string }>();
  if (!cap) throw new CaptureError(`unknown capture ${captureId}`);

  // Atomic claim. A second run on a drafted or live in-flight capture would record every question twice.
  // A 'processing' row past the TTL belongs to a run that died; it is reclaimable.
  const cutoff = new Date(now.getTime() - (deps.processingTtlMs ?? DEFAULT_TTL_MS)).toISOString();
  const claim = await db
    .prepare(
      `UPDATE capture SET status = 'processing', processing_started_at = ?2
        WHERE id = ?1 AND (status IN ('pending', 'failed') OR (status = 'processing' AND (processing_started_at IS NULL OR processing_started_at < ?3)))`,
    )
    .bind(captureId, now.toISOString(), cutoff)
    .run();
  if (claim.meta.changes !== 1) throw new CaptureError(`capture ${captureId} is already being processed or has been drafted`);

  try {
    // Whatever a dead or failed earlier run left behind goes first, so a retry cannot duplicate it.
    await discard(db, captureId);
    const result = await run(env, captureId, cap.r2_key, request, deps, now);
    await db.prepare("UPDATE capture SET status = 'drafted', processing_started_at = NULL WHERE id = ?").bind(captureId).run();
    return result;
  } catch (e) {
    let cleanupError: unknown;
    try {
      await discard(db, captureId);
    } catch (x) {
      cleanupError = x; // surfaced below; the next claim also discards, so a retry is still safe
    }
    await db.prepare("UPDATE capture SET status = 'failed', processing_started_at = NULL WHERE id = ?").bind(captureId).run();
    if (cleanupError) throw new AggregateError([e, cleanupError], "capture failed and its partial drafts could not be removed");
    throw e; // the R2 object is deliberately untouched
  }
}

async function run(env: CaptureEnv, captureId: number, r2Key: string, req: CaptureRequest, _deps: CaptureDeps, now: Date): Promise<CaptureResult> {
  const pendingIds: number[] = [];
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

  // Size first, from metadata, so an oversized file costs no read and no API call.
  const head = await env.SCRIPTS.head(r2Key);
  if (!head) throw new CaptureError(`uploaded file ${r2Key} is missing from R2`);
  if (head.size > MAX_PDF_BYTES) {
    throw new CaptureError(`PDF is ${(head.size / 1048576).toFixed(1)}MB; the diagnosis request limit allows at most ${MAX_PDF_BYTES / 1048576}MB (base64 adds a third)`);
  }
  const obj = await env.SCRIPTS.get(r2Key);
  if (!obj) throw new CaptureError(`uploaded file ${r2Key} is missing from R2`);
  const bytes = new Uint8Array(await obj.arrayBuffer());
  // Trust the bytes, not the key's extension.
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") throw new CaptureError("uploaded file is not a PDF");

  const diagnosis: DiagnosisResult = await diagnosePaper(env, {
    subject: exam.subject,
    paperRef: `${req.paperCode} ${req.series}`,
    script: { kind: "pdf", base64: toBase64(bytes) },
    markSchemeText: req.markSchemeText,
    expectedTotalMarks: exam.max_marks,
    statements,
  });

  const paperId = await findOrCreatePaper(db, exam.subject, req.series, req.paperCode);
  // One instant for the whole paper, full ISO with time of day: the state machine relies on it.
  const at = now.toISOString();

  // The number is model output and IS persisted (question.number). Hold it to the real shape so it cannot carry prose.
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
        captureId,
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

/** Removes this capture's still-pending drafts, and only those: confirmed attempts are never touched. */
async function discard(db: D1Database, captureId: number): Promise<void> {
  const mine = "SELECT id FROM question_attempt WHERE capture_id = ?1 AND origin = 'ai_pending'";
  await db.batch([
    db.prepare(`DELETE FROM mark_loss WHERE question_attempt_id IN (${mine})`).bind(captureId),
    db.prepare(`DELETE FROM attempt_statement WHERE question_attempt_id IN (${mine})`).bind(captureId),
    db.prepare("DELETE FROM question_attempt WHERE capture_id = ?1 AND origin = 'ai_pending'").bind(captureId),
  ]);
}
