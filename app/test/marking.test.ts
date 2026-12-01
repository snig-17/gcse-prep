import { afterEach, describe, expect, it, vi } from "vitest";
import { env as workerEnv } from "cloudflare:workers";
import { diagnosePaper } from "../src/marking/claude";
import { seedErrorCategories } from "../seed/seed";
import type { PaperDiagnosisInput, SpecStatement } from "../src/marking/schema";

const env = { ANTHROPIC_API_KEY: "test-key" };

const STATEMENTS: SpecStatement[] = [
  { code: "1.1.1", text: "Cache", topicPath: "1.1 Architecture", guidance: "Required: levels of cache. Not required: cache coherence protocols." },
  { code: "1.1.2", text: "The Fetch-Decode-Execute cycle", topicPath: "1.1 Architecture", guidance: "Required: FDE steps. Not required: pipelining." },
  { code: "2.1.1", text: "Searching algorithms", topicPath: "2.1 Algorithms", guidance: null },
  { code: "2.2.1", text: "Sorting algorithms", topicPath: "2.2 Sorting" },
];

const aPaper = (o: Partial<PaperDiagnosisInput> = {}): PaperDiagnosisInput => ({
  subject: "J277",
  paperRef: "J277/01 2024-06",
  script: { kind: "images", images: ["/9j/AAAA", "iVBORw0KGgo"] },
  markSchemeText: "MS-SECRET-Q1 award 1 mark for 'cache'",
  statements: STATEMENTS,
  ...o,
});
const paperWith = (n: number) => aPaper();

type Q = { number: string; marksAvailable?: number; marksAwarded?: number; questionType?: string; statementCodes?: string[]; losses?: any[]; markPoints?: any[]; levels?: any[] };
const q = (o: Q) => ({ marksAvailable: 2, marksAwarded: 2, questionType: "short", statementCodes: ["1.1.1"], losses: [], ...o });

function validResponse(usage: Record<string, number> = {}, questions: Q[] = [q({ number: "Q1" })]) {
  return {
    id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", stop_reason: "end_turn", stop_sequence: null,
    content: [{ type: "thinking", thinking: "...", signature: "s" }, { type: "text", text: JSON.stringify({ questions: questions.map(q) }) }],
    usage: { input_tokens: 10, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, ...usage },
  };
}
const responseWithStatementCode = (code: string, where: "codes" | "loss" = "codes") =>
  validResponse({}, [where === "codes"
    ? { number: "Q1", statementCodes: [code] }
    : { number: "Q1", marksAwarded: 1, statementCodes: ["1.1.1"], losses: [{ statementCode: code, errorCategory: "spag", }] }]);
const responseWithNoStatementsFor = (n: string) => validResponse({}, [{ number: "Q1" }, { number: n, marksAwarded: 0, statementCodes: [], losses: [] }]);

let lastBody: any;
let lastHeaders: Headers;
// Renders a complete message as the SSE stream the API sends for stream:true.
function sse(m: any): string {
  const ev = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  let out = ev("message_start", { message: { ...m, content: [], stop_reason: null, usage: { ...m.usage, output_tokens: 1 } } });
  m.content.forEach((b: any, index: number) => {
    if (b.type === "text") {
      out += ev("content_block_start", { index, content_block: { type: "text", text: "" } });
      out += ev("content_block_delta", { index, delta: { type: "text_delta", text: b.text } });
    } else {
      out += ev("content_block_start", { index, content_block: { type: "thinking", thinking: "", signature: "" } });
      out += ev("content_block_delta", { index, delta: { type: "thinking_delta", thinking: b.thinking } });
      out += ev("content_block_delta", { index, delta: { type: "signature_delta", signature: b.signature } });
    }
    out += ev("content_block_stop", { index });
  });
  out += ev("message_delta", { delta: { stop_reason: m.stop_reason, stop_sequence: null }, usage: { output_tokens: m.usage.output_tokens } });
  return out + ev("message_stop", {});
}
function mockFetch(payload: unknown, status = 200) {
  const f = vi.fn(async (_url: any, init: any) => {
    lastBody = JSON.parse(init.body);
    lastHeaders = new Headers(init.headers);
    return new Response(sse(payload), { status, headers: { "content-type": "text/event-stream" } });
  });
  vi.stubGlobal("fetch", f);
  return f;
}
async function captureRequestBody(run: () => Promise<unknown>) {
  mockFetch(validResponse());
  await run();
  return lastBody;
}
afterEach(() => vi.unstubAllGlobals());

describe("request shape", () => {
  it("sends one request for the whole paper, not one per question", async () => {
    const f = mockFetch(validResponse({}, Array.from({ length: 12 }, (_, i) => ({ number: `Q${i + 1}` }))));
    const r = await diagnosePaper(env, paperWith(12));
    expect(f).toHaveBeenCalledTimes(1);
    expect(r.questions).toHaveLength(12);
  });

  it("sends the model, effort, thinking and fallback the spec fixes", async () => {
    const body = await captureRequestBody(() => diagnosePaper(env, aPaper()));
    expect(body.model).toBe("claude-opus-5-5");
    expect(body.output_config.effort).toBe("high");
    expect(body.thinking).toEqual({ type: "adaptive" });
    expect(body.fallbacks).toBe("default");
    expect(lastHeaders.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
  });

  it("asks for typed JSON via structured outputs", async () => {
    const body = await captureRequestBody(() => diagnosePaper(env, aPaper()));
    expect(body.output_config.format.type).toBe("json_schema");
    expect(body.output_config.format.schema.properties.questions).toBeDefined();
  });

  it("puts the stable prefix before the volatile script so caching can hit", async () => {
    const body = await captureRequestBody(() => diagnosePaper(env, aPaper()));
    const marked = body.system.filter((b: any) => b.cache_control);
    expect(marked.length).toBeGreaterThan(0);
    expect(JSON.stringify(body.system)).toContain("spec statement");
  });

  it("orders system blocks taxonomy, statements, mark scheme, breakpoints on the first two only (1h)", async () => {
    const body = await captureRequestBody(() => diagnosePaper(env, aPaper()));
    const t = body.system.map((b: any) => b.text as string);
    expect(t).toHaveLength(3);
    expect(t[0]).toContain("Error taxonomy");
    expect(t[1]).toContain("Spec statement list");
    expect(t[2]).toContain("MS-SECRET-Q1");
    expect(body.system[0].cache_control).toEqual({ type: "ephemeral", ttl: "1h" });
    expect(body.system[1].cache_control).toEqual({ type: "ephemeral", ttl: "1h" });
    expect(body.system[2].cache_control).toBeUndefined();
  });

  it("never caches the per-paper mark scheme, which a one-request-per-paper flow would write and never read", async () => {
    const body = await captureRequestBody(() => diagnosePaper(env, aPaper()));
    const markScheme = body.system.find((b: any) => b.text.includes("MS-SECRET-Q1"));
    expect(markScheme.cache_control).toBeUndefined();
    // Every cached block must be free of per-paper content, or the entry could never be read.
    for (const b of body.system.filter((b: any) => b.cache_control)) expect(b.text).not.toContain("MS-SECRET-Q1");
  });

  it("shares the cached blocks across papers and subjects where it can", async () => {
    const a = await captureRequestBody(() => diagnosePaper(env, aPaper()));
    const b = await captureRequestBody(() => diagnosePaper(env, aPaper({ markSchemeText: "different scheme", paperRef: "J277/02" })));
    expect(b.system[0]).toEqual(a.system[0]);
    expect(b.system[1]).toEqual(a.system[1]);
    expect(b.system[2]).not.toEqual(a.system[2]);
    const other = await captureRequestBody(() => diagnosePaper(env, aPaper({ subject: "4PH1" })));
    expect(other.system[0]).toEqual(a.system[0]);
  });

  it("streams, with a budget big enough for thinking plus a long paper", async () => {
    const body = await captureRequestBody(() => diagnosePaper(env, aPaper()));
    expect(body.stream).toBe(true);
    expect(body.max_tokens).toBeGreaterThanOrEqual(32000);
  });

  it("keeps the script and paper ref out of system and puts images in messages", async () => {
    const body = await captureRequestBody(() => diagnosePaper(env, aPaper()));
    const sys = JSON.stringify(body.system);
    expect(sys).not.toContain("J277/01 2024-06");
    expect(sys).not.toContain("/9j/AAAA");
    const imgs = body.messages[0].content.filter((b: any) => b.type === "image");
    expect(imgs).toHaveLength(2);
    expect(imgs[0].source.media_type).toBe("image/jpeg");
    expect(imgs[1].source.media_type).toBe("image/png");
  });

  it("renders a byte-identical prefix for different scripts and any statement order", async () => {
    const a = await captureRequestBody(() => diagnosePaper(env, aPaper()));
    const b = await captureRequestBody(() =>
      diagnosePaper(env, aPaper({ script: { kind: "images", images: ["/9j/ZZZZ"] }, paperRef: "other", statements: [...STATEMENTS].reverse() })),
    );
    expect(JSON.stringify(b.system)).toBe(JSON.stringify(a.system));
  });
});

describe("error taxonomy", () => {
  const SPEC_KEYS = ["missing_unit", "sig_figs", "prefix_conversion", "no_working_shown", "described_not_explained", "command_word_ignored", "data_not_quoted", "erl_violation", "algorithm_not_specified", "assertion_not_judgement", "criteria_not_stated", "accuracy_vs_reliability", "spag"];

  it("is exactly design 7.4's thirteen keys, in the prompt and the response enum", async () => {
    const body = await captureRequestBody(() => diagnosePaper(env, aPaper()));
    const enumKeys = body.output_config.format.schema.properties.questions.items.properties.losses.items.properties.errorCategory.enum;
    expect([...enumKeys].sort()).toEqual([...SPEC_KEYS].sort());
    for (const k of SPEC_KEYS) expect(body.system[0].text).toContain(`- ${k}:`);
  });

  it("seeds error_category from the same list, with a subject_family on every row", async () => {
    await workerEnv.DB.prepare("DELETE FROM error_category").run();
    expect(await seedErrorCategories(workerEnv.DB)).toBe(13);
    const rows = (await workerEnv.DB.prepare("SELECT key, subject_family FROM error_category").all<{ key: string; subject_family: string }>()).results;
    expect(rows.map((r) => r.key).sort()).toEqual([...SPEC_KEYS].sort());
    expect(rows.every((r) => r.subject_family)).toBe(true);
    await seedErrorCategories(workerEnv.DB); // idempotent
    expect((await workerEnv.DB.prepare("SELECT COUNT(*) n FROM error_category").first<{ n: number }>())!.n).toBe(13);
  });
});

describe("completeness check", () => {
  const two = [{ number: "Q1", marksAvailable: 2, marksAwarded: 2 }, { number: "Q2", marksAvailable: 3, marksAwarded: 1 }];

  it("flags, without throwing, when marks do not sum to the paper's max_marks", async () => {
    mockFetch(validResponse({}, two));
    const r = await diagnosePaper(env, aPaper({ expectedTotalMarks: 80 }));
    expect(r.totalMarksMismatch).toEqual({ expected: 80, actual: 5 });
    expect(r.questions).toHaveLength(2);
  });

  it("raises no flag when the marks sum matches, or when no total was given", async () => {
    mockFetch(validResponse({}, two));
    expect((await diagnosePaper(env, aPaper({ expectedTotalMarks: 5 }))).totalMarksMismatch).toBeUndefined();
    expect((await diagnosePaper(env, aPaper())).totalMarksMismatch).toBeUndefined();
  });
});

describe("scope guidance", () => {
  it("includes both Required and Not required text so exclusions reach the model", async () => {
    const body = await captureRequestBody(() => diagnosePaper(env, aPaper()));
    const stmts = body.system[1].text as string;
    expect(stmts).toContain("Not required: cache coherence protocols");
    expect(stmts).toContain("Required: levels of cache");
    expect(stmts).toContain("Not required: pipelining");
  });

  it("tells the model never to map onto an aspect listed as Not required", async () => {
    const body = await captureRequestBody(() => diagnosePaper(env, aPaper()));
    expect(body.system[0].text).toMatch(/Never map a question to a statement if that aspect is listed under .Not required./);
  });

  it("states guidance once per sub-topic rather than per statement", async () => {
    const many = [1, 2, 3, 4, 5].map((i) => ({ code: i === 1 ? "1.1.1" : `3.1.${i}`, text: `s${i}`, topicPath: "3.1 Networks", guidance: "Required: LAN. Not required: ATM." }));
    const body = await captureRequestBody(() => diagnosePaper(env, aPaper({ statements: many })));
    expect((body.system[1].text as string).match(/Not required: ATM/g)).toHaveLength(1);
  });

  it("copes with statements that have no guidance", async () => {
    const body = await captureRequestBody(() => diagnosePaper(env, aPaper()));
    expect(body.system[1].text).toContain("2.2.1: Sorting algorithms");
  });
});

describe("validation against the spine", () => {
  it("rejects a statement code that is not in the spine", async () => {
    mockFetch(responseWithStatementCode("9.99Z"));
    await expect(diagnosePaper(env, aPaper())).rejects.toThrow(/unknown statement code/i);
  });

  it("rejects an unknown code that appears only inside a loss", async () => {
    mockFetch(responseWithStatementCode("9.99Z", "loss"));
    await expect(diagnosePaper(env, aPaper())).rejects.toThrow(/unknown statement code/i);
  });

  it("accepts every valid code and keeps losses", async () => {
    mockFetch(validResponse({}, [{ number: "Q1", marksAwarded: 0, statementCodes: ["1.1.1", "2.1.1"], losses: [{ statementCode: "2.1.1", errorCategory: "algorithm_not_specified" }] }]));
    const r = await diagnosePaper(env, aPaper());
    expect(r.questions[0].statementCodes).toEqual(["1.1.1", "2.1.1"]);
    expect(r.questions[0].losses[0].errorCategory).toBe("algorithm_not_specified");
    expect(r.questions[0].unmapped).toBe(false);
  });

  it("rejects an unknown error category", async () => {
    mockFetch(validResponse({}, [{ number: "Q1", marksAwarded: 1, losses: [{ statementCode: "1.1.1", errorCategory: "knowledge_gap", }] }]));
    await expect(diagnosePaper(env, aPaper())).rejects.toThrow(/error category/i);
  });
});

describe("unmapped questions", () => {
  it("marks a question unmapped rather than dropping it", async () => {
    mockFetch(responseWithNoStatementsFor("Q7"));
    const r = await diagnosePaper(env, aPaper());
    expect(r.questions.find((x) => x.number === "Q7")!.unmapped).toBe(true);
  });

  it("keeps the unmapped question's marks and does not mark mapped ones unmapped", async () => {
    mockFetch(responseWithNoStatementsFor("Q7"));
    const r = await diagnosePaper(env, aPaper());
    expect(r.questions).toHaveLength(2);
    const q7 = r.questions.find((x) => x.number === "Q7")!;
    expect([q7.marksAvailable, q7.marksAwarded]).toEqual([2, 0]);
    expect(r.questions.find((x) => x.number === "Q1")!.unmapped).toBe(false);
  });
});

describe("cache reporting", () => {
  it("reports cache read tokens so a silent cache miss is visible", async () => {
    mockFetch(validResponse({ cache_read_input_tokens: 4096 }));
    expect((await diagnosePaper(env, aPaper())).cacheReadTokens).toBe(4096);
  });

  it("reports zero (not undefined) when the API returns none", async () => {
    mockFetch(validResponse());
    expect((await diagnosePaper(env, aPaper())).cacheReadTokens).toBe(0);
  });
});

describe("failure handling and the no-persistence rule", () => {
  it("throws, rather than returning partial data, when the model refuses after fallback", async () => {
    mockFetch({ ...validResponse(), stop_reason: "refusal", content: [] });
    await expect(diagnosePaper(env, aPaper())).rejects.toThrow(/refus/i);
  });

  it("throws on truncation and on an empty question list", async () => {
    mockFetch({ ...validResponse(), stop_reason: "max_tokens" });
    await expect(diagnosePaper(env, aPaper())).rejects.toThrow(/truncated/i);
    mockFetch(validResponse({}, []));
    await expect(diagnosePaper(env, aPaper())).rejects.toThrow(/no questions/i);
  });

  it("rejects impossible marks and duplicate question numbers", async () => {
    mockFetch(validResponse({}, [{ number: "Q1", marksAvailable: 2, marksAwarded: 3 }]));
    await expect(diagnosePaper(env, aPaper())).rejects.toThrow(/invalid marks/i);
    mockFetch(validResponse({}, [{ number: "Q1" }, { number: "Q1" }]));
    await expect(diagnosePaper(env, aPaper())).rejects.toThrow(/duplicate/i);
  });

  it("never touches storage: only the API key is read from env", async () => {
    mockFetch(validResponse());
    const guarded = new Proxy({ ANTHROPIC_API_KEY: "k" } as any, {
      get(t, p) {
        if (p === "ANTHROPIC_API_KEY") return t[p];
        throw new Error(`diagnosePaper touched env.${String(p)}`);
      },
    });
    await expect(diagnosePaper(guarded, aPaper())).resolves.toBeDefined();
  });

  it("does not echo mark-scheme text in thrown errors or results", async () => {
    mockFetch(responseWithStatementCode("9.99Z"));
    const err = await diagnosePaper(env, aPaper()).catch((e) => e);
    expect(String(err.message)).not.toContain("MS-SECRET");
    mockFetch(validResponse());
    expect(JSON.stringify(await diagnosePaper(env, aPaper()))).not.toContain("MS-SECRET");
  });

  it("sends a PDF as a document block before the text block, and keeps PDF bytes out of system", async () => {
    const body = await captureRequestBody(() => diagnosePaper(env, aPaper({ script: { kind: "pdf", base64: "JVBERi0xLjc-PDFDATA" } })));
    const c = body.messages[0].content;
    expect(c[0]).toEqual({ type: "document", source: { type: "base64", media_type: "application/pdf", data: "JVBERi0xLjc-PDFDATA" } });
    expect(c[c.length - 1].type).toBe("text");
    expect(c.findIndex((b: any) => b.type === "document")).toBeLessThan(c.findIndex((b: any) => b.type === "text"));
    expect(JSON.stringify(body.system)).not.toContain("PDFDATA");
  });

  it("asks for no explanation text: not in the schema, not in the prompt", async () => {
    const body = await captureRequestBody(() => diagnosePaper(env, aPaper()));
    const lossProps = body.output_config.format.schema.properties.questions.items.properties.losses.items;
    expect(lossProps.properties.explanation).toBeUndefined();
    expect(lossProps.required).not.toContain("explanation");
    expect(JSON.stringify(body.system)).not.toMatch(/explanation/i);
  });

  it("refuses to call the API with an empty PDF", async () => {
    const f = mockFetch(validResponse());
    await expect(diagnosePaper(env, aPaper({ script: { kind: "pdf", base64: "" } }))).rejects.toThrow();
    expect(f).not.toHaveBeenCalled();
  });

  it("refuses to call the API with no script images", async () => {
    const f = mockFetch(validResponse());
    await expect(diagnosePaper(env, aPaper({ script: { kind: "images", images: [] } }))).rejects.toThrow();
    expect(f).not.toHaveBeenCalled();
  });
});

// ---- CRITICAL 2 (final review): the tick list is not for levels-marked answers (design 7.2a) ----
describe("levels-marked questions get descriptors, never a per-mark tick list", () => {
  const levels = (n: number) => [
    { level: 1, marksFrom: 1, marksTo: Math.floor(n / 2), text: "describes, with little support" },
    { level: 2, marksFrom: Math.floor(n / 2) + 1, marksTo: n, text: "reaches a judgement against stated criteria" },
  ];

  it("the prompt asks for the level descriptors and forbids inventing per-mark points", async () => {
    mockFetch(validResponse());
    await diagnosePaper(env, aPaper());
    const system = JSON.stringify(lastBody.system);
    expect(system).toMatch(/extended_levels/);
    expect(system).toMatch(/level descriptors/i);
    expect(system).toMatch(/NEVER invent one point per available mark/i);
    // and the response schema has somewhere to put them
    const props = lastBody.output_config.format.schema.properties.questions.items;
    expect(props.required).toContain("levels");
    expect(Object.keys(props.properties.levels.items.properties).sort()).toEqual(["level", "marksFrom", "marksTo", "text"]);
  });

  it("keeps the bands a levels question returns", async () => {
    mockFetch(validResponse({}, [{ number: "6", marksAvailable: 16, marksAwarded: 9, questionType: "extended_levels", levels: levels(16) } as any]));
    const r = await diagnosePaper(env, aPaper());
    expect(r.questions[0].levels).toHaveLength(2);
    expect(r.questions[0].levels[1]).toEqual({ level: 2, marksFrom: 9, marksTo: 16, text: "reaches a judgement against stated criteria" });
  });

  it("DROPS per-mark points a model returns for a levels question: 16 invented tick boxes never reach her", async () => {
    const invented = Array.from({ length: 16 }, (_, i) => ({ text: `invented point ${i + 1}`, statementCode: "1.1.1", errorCategory: "spag" }));
    mockFetch(validResponse({}, [
      { number: "6", marksAvailable: 16, marksAwarded: 9, questionType: "extended_levels", markPoints: invented, levels: levels(16) } as any,
    ]));
    const r = await diagnosePaper(env, aPaper());
    expect(r.questions[0].markPoints).toEqual([]);
    expect(r.questions[0].levels.length).toBeGreaterThan(0);
  });

  it("keeps bands off a question that is not levels-marked", async () => {
    const points = [{ text: "a real mark point", statementCode: "1.1.1", errorCategory: "spag" }];
    mockFetch(validResponse({}, [{ number: "1", marksAvailable: 4, questionType: "short", markPoints: points, levels: levels(4) } as any]));
    const r = await diagnosePaper(env, aPaper());
    expect(r.questions[0].levels).toEqual([]);
    expect(r.questions[0].markPoints).toHaveLength(1);
  });

  it("refuses a band that is not a band, or does not fit the question", async () => {
    const bad = (l: any) =>
      validResponse({}, [{ number: "6", marksAvailable: 8, marksAwarded: 4, questionType: "extended_levels", levels: [l] } as any]);
    mockFetch(bad({ level: 1, marksFrom: 5, marksTo: 2, text: "backwards" }));
    await expect(diagnosePaper(env, aPaper())).rejects.toThrow(/level band out of range/i);
    mockFetch(bad({ level: 1, marksFrom: 1, marksTo: 99, text: "bigger than the question" }));
    await expect(diagnosePaper(env, aPaper())).rejects.toThrow(/level band out of range/i);
    mockFetch(bad({ level: 1, marksFrom: 1, marksTo: 4, text: 7 }));
    await expect(diagnosePaper(env, aPaper())).rejects.toThrow(/invalid level descriptor/i);
  });
});

// ---- IMPORTANT 1 (final review): the prompt's premise must match design 7.6 ----
// 7.6: "She annotates nothing and writes no score." The prompt used to open "has ALREADY been
// marked by a teacher or from the mark scheme. Read the marks the marker gave", so marksAwarded
// and every loss were read off annotations that are not on the page - and that number is shown to
// her as the AI's reading and is the sole input to the disagreement flag and escalation ordering.
describe("the diagnosis premise: an UNMARKED script (design 7.6)", () => {
  const promptText = async () => {
    mockFetch(validResponse());
    await diagnosePaper(env, aPaper());
    return JSON.stringify(lastBody.system) + "\n" + JSON.stringify(lastBody.messages);
  };

  it("never claims the script is already marked, and never asks for a marker's marks", async () => {
    const text = await promptText();
    expect(text).not.toMatch(/ALREADY been marked/i);
    expect(text).not.toMatch(/Read the marks the marker gave/i);
    expect(text).not.toMatch(/marks the (marker|teacher) (gave|awarded)/i);
    // "Marked script for paper ..." in the user turn was the same false premise.
    expect(text).not.toMatch(/Marked script for paper/);
  });

  it("says the script is unmarked and is to be marked against the supplied mark scheme", async () => {
    const text = await promptText();
    expect(text).toMatch(/UNMARKED/);
    expect(text).toMatch(/no marker's annotations and no score/i);
    expect(text).toMatch(/against the mark scheme supplied/i);
  });
});

// ---- IMPORTANT (open finding 4): the levels protection hangs on an unverified model label ----
// `questionType` is the model's own word and nothing cross-checks it, yet since design 7.2a it is
// the SOLE gate on a Critical: a History 16-marker the model labels `short` gets 16 invented tick
// boxes again. And when the model DOES return bands for a question it labelled non-levels, those
// bands - the one corroborating signal that the label is wrong - were dropped in silence. Keep the
// refusal; raise the signal.
describe("a questionType the model's own output contradicts is surfaced, not dropped", () => {
  const bands = (n: number) => [
    { level: 1, marksFrom: 1, marksTo: Math.floor(n / 2), text: "describes" },
    { level: 2, marksFrom: Math.floor(n / 2) + 1, marksTo: n, text: "judges" },
  ];
  const points = (n: number, code = "1.1.1") =>
    Array.from({ length: n }, (_, i) => ({ text: `point ${i + 1}`, statementCode: code, errorCategory: "spag" }));

  it("raises a doubt when bands come back for a question labelled short, and still drops them", async () => {
    mockFetch(validResponse({}, [
      { number: "6", marksAvailable: 16, marksAwarded: 9, questionType: "short", markPoints: points(16), levels: bands(16) } as any,
    ]));
    const r = await diagnosePaper(env, aPaper());
    expect(r.questions[0].levels).toEqual([]); // the refusal stays
    expect(r.questionTypeDoubts).toEqual([
      { number: "6", marksAvailable: 16, questionType: "short", kind: "bands_on_non_levels" },
    ]);
  });

  it("raises a doubt when a long answer comes back as per-mark points with no bands", async () => {
    for (const marks of [6, 8, 16]) {
      mockFetch(validResponse({}, [
        { number: "6", marksAvailable: marks, marksAwarded: 3, questionType: "short", markPoints: points(marks) } as any,
      ]));
      const r = await diagnosePaper(env, aPaper());
      expect(r.questionTypeDoubts, `${marks} marks`).toEqual([
        { number: "6", marksAvailable: marks, questionType: "short", kind: "points_without_bands" },
      ]);
    }
  });

  it("stays quiet where there is nothing to doubt", async () => {
    // a short 4-marker with 4 points, a calculation, and a properly labelled levels answer
    mockFetch(validResponse({}, [
      { number: "1", marksAvailable: 4, marksAwarded: 4, questionType: "short", markPoints: points(4) } as any,
      { number: "2", marksAvailable: 5, marksAwarded: 5, questionType: "calculation", markPoints: points(5) } as any,
      { number: "6", marksAvailable: 16, marksAwarded: 9, questionType: "extended_levels", levels: bands(16) } as any,
    ]));
    expect((await diagnosePaper(env, aPaper())).questionTypeDoubts).toEqual([]);
  });

  it("does not relabel the question: the model's label is what was recorded, doubt and all", async () => {
    mockFetch(validResponse({}, [
      { number: "6", marksAvailable: 16, marksAwarded: 9, questionType: "short", markPoints: points(16), levels: bands(16) } as any,
    ]));
    const r = await diagnosePaper(env, aPaper());
    // believing the bands over the label would be the same mistake with the sign reversed
    expect(r.questions[0].questionType).toBe("short");
    expect(r.questions[0].markPoints).toHaveLength(16);
    expect(r.questionTypeDoubts[0].kind).toBe("bands_on_non_levels");
  });

  it("carries one entry per doubtful question, and no question text", async () => {
    mockFetch(validResponse({}, [
      { number: "5", marksAvailable: 6, marksAwarded: 2, questionType: "short", markPoints: points(6) } as any,
      { number: "6", marksAvailable: 16, marksAwarded: 9, questionType: "calculation", markPoints: points(16), levels: bands(16) } as any,
    ]));
    const r = await diagnosePaper(env, aPaper());
    expect(r.questionTypeDoubts.map((d) => [d.number, d.kind])).toEqual([
      ["5", "points_without_bands"],
      ["6", "bands_on_non_levels"],
    ]);
    expect(JSON.stringify(r.questionTypeDoubts)).not.toMatch(/point \d|describes|judges|MS-SECRET/);
  });
});
