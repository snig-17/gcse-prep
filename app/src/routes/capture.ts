// Capture pipeline: uploaded GoodNotes export (R2) -> whole-paper diagnosis -> PENDING drafts.
//
// Rules this module owns:
//  - Everything written here is origin 'ai_pending'. The student confirms; nothing here reaches
//    mastery, coverage or the scheduler.
//  - Exam question text and mark-scheme text exist only in the request to Claude, with ONE narrow
//    exception: each question's short mark-point wording, which the model returns so she can tick what
//    she actually wrote (design 7.2 layer 1). It is stored in draft_mark_point WITH THE PENDING DRAFT
//    and deleted on confirm, on reject and when a capture is discarded. That relaxes "never persisted"
//    only for her own database and only for the length of her marking session; the rule still stands
//    for R2, for logs, for every other table and for anything near git. Question text is never asked for.
//  - If anything fails after the claim, the capture is marked 'failed' and the uploaded file is
//    left in R2, so she never has to re-upload because our side broke.
import { diagnosePaper, type DiagnosisResult, type MarkingEnv, type QuestionDiagnosis, type QuestionTypeDoubt } from "../marking/claude";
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
  /**
   * WHEN she sat it, full ISO. Defaults to the upload instant, which is wrong whenever she sits a
   * paper and uploads it later - and design 7.6 has her sit timed papers on paper and upload
   * afterwards. Two papers sat ten days apart but uploaded the same evening used to be minutes
   * apart in the record, so the retention gap was silently refused. The state machine already
   * handles backdating and is tested for it; this just stops us lying to it.
   */
  satAt?: string;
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
  /**
   * Questions whose number was not a plausible printed number, so no draft was made (their marks
   * show up in totalMarksMismatch). `shape` describes length and character mix, never the text.
   */
  skippedQuestions: { position: number; shape: string }[];
  /**
   * Questions whose `questionType` the model's own output contradicts (marking/schema.ts). The
   * label is unverified and is the sole gate on whether an answer gets a level picker or
   * `marksAvailable` tick boxes, so the doubt is surfaced rather than dropped.
   */
  questionTypeDoubts: QuestionTypeDoubt[];
};

// The number is model output and IS persisted, so it is held to the shape of a printed number.
// Accepts: an optional leading Q, 1-3 digits, an optional ".1"/".12" part, an optional trailing ".",
// then up to three suffix parts, each one letter or a roman numeral, optionally in brackets and
// space-separated: 1, Q1, 1., 1a, 1(a), 3.2a, 01.1, 12 (b)(ii), 1 (a) (i). Total length <= 14.
// It does NOT reject prose in general - "2 a b c" matches, because a space-separated single letter
// is a legitimate sub-part spelling ("12 (b) (ii)" without the brackets). What it rejects is
// anything that is not a printed-number SHAPE: it must start with digits, it allows at most three
// one-letter-or-roman-numeral parts after them, and the whole thing is at most 14 characters, so a
// question's text cannot arrive here as its number. A number it does let through is a number she
// will see on a card and can reject. The prompt tells the model this format; keep the two in step.
const QUESTION_NUMBER = /^(?=.{1,14}$)Q?\d{1,3}(?:\.\d{1,2})?\.?(?:[ ]?\(?(?:[a-z]|ix|iv|v?i{1,3}|x|v)\)?){0,3}$/i;

/** What a rejected number looked like, without echoing it (it may be question text). */
function shapeOf(n: string): string {
  const letters = (n.match(/[A-Za-z]/g) ?? []).length;
  const digits = (n.match(/\d/g) ?? []).length;
  return `${n.length} chars: ${digits} digits, ${letters} letters`;
}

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

  const claimedAt = now.toISOString();
  try {
    // Whatever a dead or failed earlier run left behind goes first, so a retry cannot duplicate it.
    await discard(db, captureId, claimedAt);
    const result = await run(env, captureId, claimedAt, cap.r2_key, request, now);
    // Only the run that still holds the claim may finalise it.
    // The warnings are stored with the capture (counts and shapes only) so they survive a lost response.
    const done = await db
      .prepare("UPDATE capture SET status = 'drafted', processing_started_at = NULL, result_json = ? WHERE id = ? AND processing_started_at = ?")
      .bind(
        JSON.stringify({
          ...(result.totalMarksMismatch ? { totalMarksMismatch: result.totalMarksMismatch } : {}),
          unmappedQuestions: result.unmappedQuestions,
          skippedQuestions: result.skippedQuestions,
          questionTypeDoubts: result.questionTypeDoubts,
        }),
        captureId,
        claimedAt,
      )
      .run();
    if (done.meta.changes !== 1) throw new CaptureError(`capture ${captureId} was reclaimed by another run; this run's result is discarded`);
    return result;
  } catch (e) {
    let cleanupError: unknown;
    try {
      await discard(db, captureId, claimedAt);
    } catch (x) {
      cleanupError = x; // surfaced below; the next claim also discards, so a retry is still safe
    }
    // A no-op if another run has since reclaimed the capture: it is theirs now.
    await db
      .prepare("UPDATE capture SET status = 'failed', processing_started_at = NULL WHERE id = ? AND processing_started_at = ?")
      .bind(captureId, claimedAt)
      .run();
    if (cleanupError) throw new AggregateError([e, cleanupError], "capture failed and its partial drafts could not be removed");
    throw e; // the R2 object is deliberately untouched
  }
}

async function run(env: CaptureEnv, captureId: number, claimedAt: string, r2Key: string, req: CaptureRequest, now: Date): Promise<CaptureResult> {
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
  // When she says when she sat it, that is the instant; otherwise the upload instant stands in.
  // recordAttempt re-validates the format, so a bad value cannot reach the database.
  const at = req.satAt ?? now.toISOString();

  // Skip a single implausible number rather than fail the paper: a retry would fail identically,
  // while one lost question is recoverable (its marks surface in totalMarksMismatch).
  const skippedQuestions: CaptureResult["skippedQuestions"] = [];
  const usable = diagnosis.questions.filter((q, i) => {
    if (QUESTION_NUMBER.test(q.number)) return true;
    skippedQuestions.push({ position: i + 1, shape: shapeOf(q.number) });
    return false;
  });
  if (usable.length === 0) {
    throw new CaptureError(`no usable question number in the diagnosis; first rejected shape: ${skippedQuestions[0]?.shape}`);
  }
  for (const q of usable) {
    await assertStillClaimed(db, captureId, claimedAt);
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
        // A levels answer carries descriptors and no mark points, and the other types the reverse
        // (design 7.2a). claude.ts already clears the wrong one; recordAttempt refuses both.
        markPoints: q.markPoints.map((p) => ({ text: p.text, statementId: p.statementCode ? idByCode.get(p.statementCode) ?? null : null, errorCategory: p.errorCategory })),
        levels: q.levels.map((l) => ({ level: l.level, marksFrom: l.marksFrom, marksTo: l.marksTo, text: l.text })),
      }),
    );
  }

  const usableNumbers = new Set(usable.map((q) => q.number));
  return {
    pendingIds,
    ...(diagnosis.totalMarksMismatch ? { totalMarksMismatch: diagnosis.totalMarksMismatch } : {}),
    unmappedQuestions: usable.filter((q) => q.unmapped).map((q) => q.number),
    skippedQuestions,
    // Only for questions that became drafts: a skipped question has no card to warn her on.
    questionTypeDoubts: diagnosis.questionTypeDoubts.filter((d) => usableNumbers.has(d.number)),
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
  // These rows are the DRAFT's record of which statements the answer touched, and for a levels
  // answer that is ALL they are: `correct` is meaningless there, because a levels mark scheme
  // names no per-mark points. db/attempts.ts confirmAttempt therefore never inherits a levels
  // draft's statement rows as evidence - it abstains unless the confirming act says otherwise -
  // so the `correct: false` written here can no longer be applied by a no-edit confirm. The
  // coverage must stay on the draft: the level picker credits exactly these statements when she
  // judges the answer in the top band (public/logic.js buildLevelConfirmEdits).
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

async function assertStillClaimed(db: D1Database, captureId: number, claimedAt: string): Promise<void> {
  const row = await db.prepare("SELECT 1 AS ok FROM capture WHERE id = ? AND processing_started_at = ?").bind(captureId, claimedAt).first();
  if (!row) throw new CaptureError(`capture ${captureId} was reclaimed by another run; stopping`);
}

/**
 * Removes this capture's still-pending drafts, and only those: confirmed attempts are never touched,
 * and only while `claimedAt` is still the live claim, so a stalled run cannot erase its successor's work.
 */
async function discard(db: D1Database, captureId: number, claimedAt: string): Promise<void> {
  const held = "EXISTS (SELECT 1 FROM capture WHERE id = ?1 AND processing_started_at = ?2)";
  const mine = "SELECT id FROM question_attempt WHERE capture_id = ?1 AND origin = 'ai_pending'";
  await db.batch([
    db.prepare(`DELETE FROM draft_mark_point WHERE ${held} AND question_attempt_id IN (${mine})`).bind(captureId, claimedAt),
    db.prepare(`DELETE FROM draft_level WHERE ${held} AND question_attempt_id IN (${mine})`).bind(captureId, claimedAt),
    db.prepare(`DELETE FROM mark_loss WHERE ${held} AND question_attempt_id IN (${mine})`).bind(captureId, claimedAt),
    db.prepare(`DELETE FROM attempt_statement WHERE ${held} AND question_attempt_id IN (${mine})`).bind(captureId, claimedAt),
    db.prepare(`DELETE FROM question_attempt WHERE ${held} AND capture_id = ?1 AND origin = 'ai_pending'`).bind(captureId, claimedAt),
  ]);
}
