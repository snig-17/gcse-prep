import Anthropic from "@anthropic-ai/sdk";
import { buildMessages, buildSystem } from "./prompt";
import {
  DIAGNOSIS_SCHEMA,
  ERROR_CATEGORY_KEYS,
  LEVELS_LIKELY_MARKS,
  QUESTION_TYPES,
  type DiagnosisResult,
  type PaperDiagnosisInput,
  type QuestionDiagnosis,
  type QuestionTypeDoubt,
  type RawQuestion,
} from "./schema";

export type { DiagnosisResult, PaperDiagnosisInput, QuestionDiagnosis, QuestionTypeDoubt } from "./schema";

export interface MarkingEnv {
  ANTHROPIC_API_KEY: string;
}

export class DiagnosisError extends Error {}

const MAX_POINT_CHARS = 200;
/** No published levels scheme has more bands than this; a longer list is model noise. */
const MAX_LEVELS = 8;
const MODEL = "claude-opus-5-5"; // never a date-suffixed variant

/**
 * Diagnose a whole paper in ONE request. Cache writes cost more than plain input and
 * break even after 2-3 reads, so per-question requests would make caching a net loss.
 * Question/mark-scheme text lives only in this request body; nothing here persists it.
 */
export async function diagnosePaper(env: MarkingEnv, input: PaperDiagnosisInput): Promise<DiagnosisResult> {
  if (input.script.kind === "pdf" ? input.script.base64.length === 0 : input.script.images.length === 0) throw new DiagnosisError("no script");
  if (input.statements.length === 0) throw new DiagnosisError("empty statement list");

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const res = await client.beta.messages.stream({
    model: MODEL,
    max_tokens: 64000, // adaptive thinking shares this budget with the JSON for every question
    thinking: { type: "adaptive" },
    output_config: { effort: "high", format: { type: "json_schema", schema: DIAGNOSIS_SCHEMA as any } },
    fallbacks: "default",
    betas: ["server-side-fallback-2026-07-01"],
    system: buildSystem(input),
    messages: buildMessages(input),
  }).finalMessage();

  if (res.stop_reason === "refusal") throw new DiagnosisError("model refused the request (after fallback)");
  if (res.stop_reason === "max_tokens") throw new DiagnosisError("response truncated at max_tokens");

  const text = res.content.find((b) => b.type === "text");
  if (!text || text.type !== "text") throw new DiagnosisError("no text block in response");
  let parsed: { questions?: RawQuestion[] };
  try {
    parsed = JSON.parse(text.text);
  } catch {
    throw new DiagnosisError("response was not valid JSON");
  }

  const questions = validate(parsed.questions, new Set(input.statements.map((s) => s.code)));
  const result: DiagnosisResult = {
    questions,
    cacheReadTokens: res.usage?.cache_read_input_tokens ?? 0,
    // `questionType` is the model's own label and nothing cross-checks it, so where its own
    // output contradicts the label she is told. Derived from the RAW questions, because validate
    // drops the contradicting bands.
    questionTypeDoubts: questionTypeDoubts(parsed.questions ?? [], questions),
  };
  // A flag, not a throw: the student can still confirm what was found.
  if (input.expectedTotalMarks !== undefined) {
    const actual = questions.reduce((n, q) => n + q.marksAvailable, 0);
    if (actual !== input.expectedTotalMarks) result.totalMarksMismatch = { expected: input.expectedTotalMarks, actual };
  }
  return result;
}

/**
 * Where the model's output contradicts its own `questionType`. One entry per such question, in
 * the order they came back.
 *
 * Why this exists: since design 7.2a, `questionType` alone decides whether an answer gets a level
 * picker or `marksAvailable` tick boxes, and nothing verifies it. A 16-marker labelled `short`
 * gets 16 invented tick boxes again - the Critical the last wave fixed - with no sign to her. The
 * two contradictions we can see are therefore surfaced on her card. We do NOT relabel the
 * question: the model's own label is no more trustworthy than the evidence against it, and
 * guessing which to believe would be the same mistake with the sign reversed. The validated
 * questions are passed in so the counts match what was actually kept.
 */
function questionTypeDoubts(raw: RawQuestion[], kept: QuestionDiagnosis[]): QuestionTypeDoubt[] {
  const byNumber = new Map(kept.map((q) => [q.number, q]));
  const out: QuestionTypeDoubt[] = [];
  for (const r of raw) {
    const q = typeof r?.number === "string" ? byNumber.get(r.number) : undefined;
    if (!q || q.questionType === "extended_levels") continue;
    const rawBands = Array.isArray(r.levels) ? r.levels.length : 0;
    if (rawBands > 0) {
      // The one corroborating signal that the label is wrong, previously dropped in silence.
      out.push({ number: q.number, marksAvailable: q.marksAvailable, questionType: q.questionType, kind: "bands_on_non_levels" });
    } else if (q.marksAvailable >= LEVELS_LIKELY_MARKS && q.markPoints.length > 0) {
      out.push({ number: q.number, marksAvailable: q.marksAvailable, questionType: q.questionType, kind: "points_without_bands" });
    }
  }
  return out;
}

function validate(raw: RawQuestion[] | undefined, spine: Set<string>): QuestionDiagnosis[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new DiagnosisError("response contained no questions");
  const seen = new Set<string>();
  return raw.map((q) => {
    if (typeof q.number !== "string" || !q.number) throw new DiagnosisError("question without a number");
    if (seen.has(q.number)) throw new DiagnosisError(`duplicate question ${q.number}`);
    seen.add(q.number);
    if (!Number.isInteger(q.marksAvailable) || !Number.isInteger(q.marksAwarded) || q.marksAwarded < 0 || q.marksAwarded > q.marksAvailable)
      throw new DiagnosisError(`invalid marks for ${q.number}`);
    if (!(QUESTION_TYPES as readonly string[]).includes(q.questionType)) throw new DiagnosisError(`invalid question type for ${q.number}`);
    const codes = Array.isArray(q.statementCodes) ? q.statementCodes : [];
    const losses = Array.isArray(q.losses) ? q.losses : [];
    // Every code, wherever it appears, must be in the spine: coverage is counted against it.
    for (const code of [...codes, ...losses.map((l) => l.statementCode)]) {
      if (!spine.has(code)) throw new DiagnosisError(`unknown statement code "${code}" in ${q.number}`);
    }
    for (const l of losses) {
      if (!ERROR_CATEGORY_KEYS.includes(l.errorCategory)) throw new DiagnosisError(`unknown error category "${l.errorCategory}" in ${q.number}`);
    }
    // A levels-marked answer has level descriptors and NO per-mark points (design 7.2a). The
    // prompt says so, but the rule is enforced here too: a model that returns 16 invented points
    // for a 16-marker must not be able to put 16 tick boxes in front of her. Dropped, not failed,
    // for the same reason over-reported points are trimmed: a retry costs a whole paper.
    const isLevels = q.questionType === "extended_levels";
    const rawPoints = isLevels ? [] : Array.isArray(q.markPoints) ? q.markPoints : [];
    // At most one point per available mark; a model that over-reports is trimmed, not failed (a retry costs a whole paper).
    const markPoints = rawPoints.slice(0, q.marksAvailable).map((p) => {
      if (typeof p?.text !== "string") throw new DiagnosisError(`invalid mark point in ${q.number}`);
      const code = typeof p.statementCode === "string" ? p.statementCode : "";
      if (code !== "" && !spine.has(code)) throw new DiagnosisError(`unknown statement code in a mark point of ${q.number}`);
      if (!ERROR_CATEGORY_KEYS.includes(p.errorCategory)) throw new DiagnosisError(`unknown error category in a mark point of ${q.number}`);
      return { text: p.text.trim().slice(0, MAX_POINT_CHARS), statementCode: code, errorCategory: p.errorCategory };
    });
    const levels = (isLevels && Array.isArray(q.levels) ? q.levels : []).slice(0, MAX_LEVELS).map((l, i) => {
      if (typeof l?.text !== "string") throw new DiagnosisError(`invalid level descriptor in ${q.number}`);
      if (!Number.isInteger(l.level) || !Number.isInteger(l.marksFrom) || !Number.isInteger(l.marksTo)) {
        throw new DiagnosisError(`invalid level band in ${q.number}`);
      }
      // A band must be a band, and must fit the question. Nonsense here would become a nonsense
      // mark the moment she picked that level.
      if (l.marksFrom < 0 || l.marksTo < l.marksFrom || l.marksTo > q.marksAvailable) {
        throw new DiagnosisError(`level band out of range in ${q.number}`);
      }
      return { level: l.level ?? i + 1, marksFrom: l.marksFrom, marksTo: l.marksTo, text: l.text.trim().slice(0, MAX_POINT_CHARS) };
    });
    const all = [...new Set([...codes, ...losses.map((l) => l.statementCode)])];
    // Zero statements => unmapped, kept in the output so its marks stay in the ledger.
    return { ...q, statementCodes: all, losses, markPoints, levels, unmapped: all.length === 0 };
  });
}
