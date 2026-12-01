// Claude transport mock shared by the e2e and route tests: the same SSE shape the SDK streams.
import { vi } from "vitest";

function sse(m: any): string {
  const ev = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  let out = ev("message_start", { message: { ...m, content: [], stop_reason: null, usage: { ...m.usage, output_tokens: 1 } } });
  m.content.forEach((b: any, index: number) => {
    out += ev("content_block_start", { index, content_block: { type: "text", text: "" } });
    out += ev("content_block_delta", { index, delta: { type: "text_delta", text: b.text } });
    out += ev("content_block_stop", { index });
  });
  out += ev("message_delta", { delta: { stop_reason: m.stop_reason, stop_sequence: null }, usage: { output_tokens: 10 } });
  return out + ev("message_stop", {});
}

export type MockQuestion = {
  number: string;
  marksAvailable?: number;
  marksAwarded?: number;
  questionType?: string;
  statementCodes?: string[];
  losses?: { statementCode: string; errorCategory: string }[];
  markPoints?: { text: string; statementCode: string; errorCategory: string }[];
  levels?: { level: number; marksFrom: number; marksTo: number; text: string }[];
};

/** Three bands over the question's marks: the shape a levels mark scheme actually has. */
function defaultLevels(marks: number) {
  const cut = Math.max(1, Math.ceil(marks / 3));
  const bands: { level: number; marksFrom: number; marksTo: number; text: string }[] = [];
  for (let from = 1, level = 1; from <= marks; from += cut, level++) {
    bands.push({ level, marksFrom: from, marksTo: Math.min(marks, from + cut - 1), text: `LEVEL-DESCRIPTOR L${level} judgement supported against stated criteria` });
  }
  return bands;
}

/** Stubs global fetch so the Anthropic SDK receives a diagnosis of `questions`. */
export function mockDiagnosis(questions: MockQuestion[]) {
  const full = questions.map((q) => {
    const base = { marksAvailable: 2, marksAwarded: 2, questionType: "short", statementCodes: [] as string[], losses: [], ...q };
    const isLevels = base.questionType === "extended_levels";
    // Default: one wording per mark, all on the question's first statement. A levels-marked
    // question gets level descriptors and NO mark points instead (design 7.2a).
    const markPoints =
      q.markPoints ??
      (isLevels
        ? []
        : Array.from({ length: base.marksAvailable }, (_, i) => ({
            text: `MP-WORDING Q${q.number} point ${i + 1}`,
            statementCode: base.statementCodes[0] ?? "",
            errorCategory: "no_working_shown",
          })));
    const levels = q.levels ?? (isLevels ? defaultLevels(base.marksAvailable) : []);
    return { ...base, markPoints, levels };
  });
  const m = {
    id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", stop_reason: "end_turn", stop_sequence: null,
    content: [{ type: "text", text: JSON.stringify({ questions: full }) }],
    usage: { input_tokens: 10, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  };
  const f = vi.fn(async () => new Response(sse(m), { status: 200, headers: { "content-type": "text/event-stream" } }));
  vi.stubGlobal("fetch", f);
  return f;
}

/** Stubs fetch so the SDK call fails with an API error whose body is `body` (model/provider-controlled text). */
export function mockApiFailure(status: number, body: string) {
  const f = vi.fn(async () => new Response(body, { status, headers: { "content-type": "text/plain" } }));
  vi.stubGlobal("fetch", f);
  return f;
}
