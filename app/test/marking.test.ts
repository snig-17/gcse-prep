import { afterEach, describe, expect, it, vi } from "vitest";
import { diagnosePaper } from "../src/marking/claude";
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
  scriptImages: ["/9j/AAAA", "iVBORw0KGgo"],
  markSchemeText: "MS-SECRET-Q1 award 1 mark for 'cache'",
  statements: STATEMENTS,
  ...o,
});
const paperWith = (n: number) => aPaper();

type Q = { number: string; marksAvailable?: number; marksAwarded?: number; questionType?: string; statementCodes?: string[]; losses?: any[] };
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
    : { number: "Q1", marksAwarded: 1, statementCodes: ["1.1.1"], losses: [{ statementCode: code, errorCategory: "knowledge_gap", explanation: "x" }] }]);
const responseWithNoStatementsFor = (n: string) => validResponse({}, [{ number: "Q1" }, { number: n, marksAwarded: 0, statementCodes: [], losses: [] }]);

let lastBody: any;
let lastHeaders: Headers;
function mockFetch(payload: unknown, status = 200) {
  const f = vi.fn(async (_url: any, init: any) => {
    lastBody = JSON.parse(init.body);
    lastHeaders = new Headers(init.headers);
    return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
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

  it("orders system blocks taxonomy, statements, mark scheme, with the breakpoint on the last (1h)", async () => {
    const body = await captureRequestBody(() => diagnosePaper(env, aPaper()));
    const t = body.system.map((b: any) => b.text as string);
    expect(t).toHaveLength(3);
    expect(t[0]).toContain("Error taxonomy");
    expect(t[1]).toContain("Spec statement list");
    expect(t[2]).toContain("MS-SECRET-Q1");
    expect(body.system[0].cache_control).toBeUndefined();
    expect(body.system[1].cache_control).toBeUndefined();
    expect(body.system[2].cache_control).toEqual({ type: "ephemeral", ttl: "1h" });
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
      diagnosePaper(env, aPaper({ scriptImages: ["/9j/ZZZZ"], paperRef: "other", statements: [...STATEMENTS].reverse() })),
    );
    expect(JSON.stringify(b.system)).toBe(JSON.stringify(a.system));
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
    mockFetch(validResponse({}, [{ number: "Q1", marksAwarded: 0, statementCodes: ["1.1.1", "2.1.1"], losses: [{ statementCode: "2.1.1", errorCategory: "logic_error", explanation: "off by one" }] }]));
    const r = await diagnosePaper(env, aPaper());
    expect(r.questions[0].statementCodes).toEqual(["1.1.1", "2.1.1"]);
    expect(r.questions[0].losses[0].errorCategory).toBe("logic_error");
    expect(r.questions[0].unmapped).toBe(false);
  });

  it("rejects an unknown error category", async () => {
    mockFetch(validResponse({}, [{ number: "Q1", marksAwarded: 1, losses: [{ statementCode: "1.1.1", errorCategory: "vibes", explanation: "x" }] }]));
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

  it("refuses to call the API with no script images", async () => {
    const f = mockFetch(validResponse());
    await expect(diagnosePaper(env, aPaper({ scriptImages: [] }))).rejects.toThrow();
    expect(f).not.toHaveBeenCalled();
  });
});
