import Anthropic from "@anthropic-ai/sdk";
import { buildMessages, buildSystem } from "./prompt";
import {
  DIAGNOSIS_SCHEMA,
  ERROR_CATEGORY_KEYS,
  QUESTION_TYPES,
  type DiagnosisResult,
  type PaperDiagnosisInput,
  type QuestionDiagnosis,
  type RawQuestion,
} from "./schema";

export type { DiagnosisResult, PaperDiagnosisInput, QuestionDiagnosis } from "./schema";

export interface MarkingEnv {
  ANTHROPIC_API_KEY: string;
}

export class DiagnosisError extends Error {}

const MAX_POINT_CHARS = 200;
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
  const result: DiagnosisResult = { questions, cacheReadTokens: res.usage?.cache_read_input_tokens ?? 0 };
  // A flag, not a throw: the student can still confirm what was found.
  if (input.expectedTotalMarks !== undefined) {
    const actual = questions.reduce((n, q) => n + q.marksAvailable, 0);
    if (actual !== input.expectedTotalMarks) result.totalMarksMismatch = { expected: input.expectedTotalMarks, actual };
  }
  return result;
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
    const rawPoints = Array.isArray(q.markPoints) ? q.markPoints : [];
    // At most one point per available mark; a model that over-reports is trimmed, not failed (a retry costs a whole paper).
    const markPoints = rawPoints.slice(0, q.marksAvailable).map((p) => {
      if (typeof p?.text !== "string") throw new DiagnosisError(`invalid mark point in ${q.number}`);
      const code = typeof p.statementCode === "string" ? p.statementCode : "";
      if (code !== "" && !spine.has(code)) throw new DiagnosisError(`unknown statement code in a mark point of ${q.number}`);
      if (!ERROR_CATEGORY_KEYS.includes(p.errorCategory)) throw new DiagnosisError(`unknown error category in a mark point of ${q.number}`);
      return { text: p.text.trim().slice(0, MAX_POINT_CHARS), statementCode: code, errorCategory: p.errorCategory };
    });
    const all = [...new Set([...codes, ...losses.map((l) => l.statementCode)])];
    // Zero statements => unmapped, kept in the output so its marks stay in the ledger.
    return { ...q, statementCodes: all, losses, markPoints, unmapped: all.length === 0 };
  });
}
