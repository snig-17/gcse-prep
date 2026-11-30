import { env as workerEnv } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listPending } from "../src/db/attempts";
import { getMastery, listMastery } from "../src/db/mastery";
import { processCapture, type CaptureDeps, type CaptureRequest } from "../src/routes/capture";
import { seedExamPapers, seedStatements } from "../seed/seed";

const db = workerEnv.DB;
const env = { DB: db, SCRIPTS: workerEnv.SCRIPTS, ANTHROPIC_API_KEY: "test-key" };

const MARK_SCHEME_SENTINEL = "MS-SENTINEL-7f3a award 1 mark for 'cache'";
const QUESTION_SENTINEL = "QTEXT-SENTINEL-91bc: State two uses of cache";
const EXPLANATION_SENTINEL = "EXPL-SENTINEL-55de the student wrote nothing about cache";

const J277_01 = "J277/01"; // seeded exam_paper, max_marks 80
const request = (o: Partial<CaptureRequest> = {}): CaptureRequest => ({ paperCode: J277_01, series: "2024-06", markSchemeText: MARK_SCHEME_SENTINEL, ...o });
const NOW = new Date("2027-01-15T10:20:30.000Z");
const deps = (o: Partial<CaptureDeps> = {}): CaptureDeps => ({ renderPages: async () => ["/9j/AAAA"], now: () => NOW, ...o });

// --- Claude transport mock (same SSE shape the SDK streams) -------------------------------------
let lastBody: any;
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
type Q = { number: string; marksAvailable?: number; marksAwarded?: number; questionType?: string; statementCodes?: string[]; losses?: any[] };
const q = (o: Q) => ({ marksAvailable: 2, marksAwarded: 2, questionType: "short", statementCodes: [], losses: [], ...o });
function respond(questions: Q[], stop_reason = "end_turn") {
  const m = {
    id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", stop_reason, stop_sequence: null,
    content: [{ type: "text", text: JSON.stringify({ questions: questions.map(q) }) }],
    usage: { input_tokens: 10, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  };
  const f = vi.fn(async (_u: any, init: any) => {
    lastBody = JSON.parse(init.body);
    return new Response(sse(m), { status: 200, headers: { "content-type": "text/event-stream" } });
  });
  vi.stubGlobal("fetch", f);
  return f;
}
afterEach(() => vi.unstubAllGlobals());

// --- fixtures ----------------------------------------------------------------------------------
let CODE_A: string; // two real seeded J277 statement codes
let CODE_B: string;
let captureId: number;
let key: string;

const TABLES = ["mark_loss", "mark_reading", "attempt_statement", "question_attempt", "question", "paper", "mastery", "capture", "error_category", "exam_paper", "spec_statement"];

beforeEach(async () => {
  for (const t of TABLES) await db.prepare(`DELETE FROM ${t}`).run();
  // Seed the spine and the papers, but NOT error_category: the pipeline must cope with that itself.
  await seedStatements(db, [
    { subject: "J277", code: "1.1.1", text: "Cache", topicPath: "1.1 Architecture", assessedOnPaper1: true },
    { subject: "J277", code: "1.1.2", text: "Fetch-Decode-Execute", topicPath: "1.1 Architecture", assessedOnPaper1: true },
    { subject: "J277", code: "2.1.1", text: "Searching", topicPath: "2.1 Algorithms", assessedOnPaper1: false },
  ] as any);
  await seedExamPapers(db);
  [CODE_A, CODE_B] = ["1.1.1", "1.1.2"];
  key = `cs/${crypto.randomUUID()}.pdf`;
  await workerEnv.SCRIPTS.put(key, new TextEncoder().encode("%PDF-1.7 fake"));
  const ins = await db.prepare("INSERT INTO capture (r2_key, subject, uploaded_at, status) VALUES (?, 'cs', ?, 'pending')").bind(key, "2027-01-15T09:00:00.000Z").run();
  captureId = ins.meta.last_row_id;
});

const statusOf = async (id: number) => (await db.prepare("SELECT status FROM capture WHERE id = ?").bind(id).first<{ status: string }>())!.status;
const originOf = async (id: number) => (await db.prepare("SELECT origin FROM question_attempt WHERE id = ?").bind(id).first<{ origin: string }>())!.origin;
const r2Has = async (k: string) => (await workerEnv.SCRIPTS.head(k)) !== null;
const count = async (t: string) => (await db.prepare(`SELECT COUNT(*) n FROM ${t}`).first<{ n: number }>())!.n;

// Every column of every table, dumped as one string. Dynamic over sqlite_master so a new table can't hide text.
async function dumpAllText(d: D1Database): Promise<string> {
  const tables = (await d.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'").all<{ name: string }>()).results;
  let out = "";
  for (const t of tables) out += JSON.stringify((await d.prepare(`SELECT * FROM "${t.name}"`).all()).results) + "\n";
  return out;
}
async function dumpR2(): Promise<string> {
  let out = "";
  for (const o of (await workerEnv.SCRIPTS.list()).objects) out += await (await workerEnv.SCRIPTS.get(o.key))!.text();
  return out;
}

const goodPaper = () =>
  respond([
    q({ number: "1a", marksAvailable: 2, marksAwarded: 1, statementCodes: [CODE_A, CODE_B], losses: [{ statementCode: CODE_A, errorCategory: "described_not_explained", explanation: EXPLANATION_SENTINEL }] }),
    q({ number: "1b", marksAvailable: 3, marksAwarded: 3, statementCodes: [CODE_B] }),
    q({ number: "2", marksAvailable: 1, marksAwarded: 0, statementCodes: [] }),
  ]);

describe("the pipeline, end to end against a database that was never seeded with error categories", () => {
  it("runs: upload in R2 -> diagnosis -> pending drafts, with losses recorded (needs seedErrorCategories)", async () => {
    expect(await count("error_category")).toBe(0);
    goodPaper();
    const { pendingIds } = await processCapture(env, captureId, request(), deps());
    expect(pendingIds).toHaveLength(3);
    expect(await count("error_category")).toBe(13);
    expect(await count("mark_loss")).toBe(1);
    const pending = await listPending(db);
    expect(pending.map((p) => p.questionNumber)).toEqual(["1a", "1b", "2"]);
    expect(pending[0].losses).toEqual([{ statementId: expect.any(Number), errorCategory: "described_not_explained" }]);
    expect(await statusOf(captureId)).toBe("drafted");
  });
});

describe("pending only", () => {
  it("writes every diagnosed question as ai_pending", async () => {
    goodPaper();
    const { pendingIds } = await processCapture(env, captureId, request(), deps());
    expect(pendingIds).toHaveLength(3);
    for (const id of pendingIds) expect(await originOf(id)).toBe("ai_pending");
    expect(await count("question_attempt")).toBe(3);
  });

  it("reaches nothing before the student confirms: no mastery movement, no applied evidence", async () => {
    goodPaper();
    await processCapture(env, captureId, request(), deps());
    expect(await listMastery(db)).toEqual([]);
    expect((await getMastery(db, (await db.prepare("SELECT id FROM spec_statement WHERE code = '1.1.1'").first<{ id: number }>())!.id)).state).toBe("unseen");
    expect(await count("question_attempt WHERE origin <> 'ai_pending'")).toBe(0);
    expect(await count("attempt_statement WHERE applied = 1")).toBe(0);
  });
});

describe("no exam text is stored", () => {
  it("stores no mark-scheme or question text in D1 or R2", async () => {
    // The model echoes question text and mark-scheme text into the only free-text field it has.
    const f = respond([
      q({ number: "1a", marksAwarded: 1, statementCodes: [CODE_A], losses: [{ statementCode: CODE_A, errorCategory: "spag", explanation: `${EXPLANATION_SENTINEL} ${QUESTION_SENTINEL} ${MARK_SCHEME_SENTINEL}` }] }),
    ]);
    await processCapture(env, captureId, request({ markSchemeText: `${MARK_SCHEME_SENTINEL} ${QUESTION_SENTINEL}` }), deps());
    // Non-vacuous: the sentinel really travelled in the request body ...
    expect(f).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(lastBody.system)).toContain("MS-SENTINEL-7f3a");
    const dump = await dumpAllText(db);
    // ... and the dump really contains what the pipeline wrote (the loss row, the question number).
    expect(dump).toContain('"number":"1a"');
    expect(dump).toContain('"origin":"ai_pending"');
    expect(await count("mark_loss")).toBe(1);
    for (const s of ["MS-SENTINEL", "EXPL-SENTINEL", "QTEXT-SENTINEL", "State two uses"]) expect(dump).not.toContain(s);
    const r2 = await dumpR2();
    expect(r2).toContain("%PDF-1.7 fake"); // the R2 dump is live, too
    for (const s of ["MS-SENTINEL", "EXPL-SENTINEL", "QTEXT-SENTINEL"]) expect(r2).not.toContain(s);
  });

  it("refuses a question number that is really text, since the number is persisted", async () => {
    respond([q({ number: QUESTION_SENTINEL })]);
    await expect(processCapture(env, captureId, request(), deps())).rejects.toThrow(/question number/);
    expect(await statusOf(captureId)).toBe("failed");
    expect(await dumpAllText(db)).not.toContain("QTEXT-SENTINEL");
  });
});

describe("failure", () => {
  it("records the capture as failed and keeps the upload when diagnosis throws", async () => {
    respond([q({ number: "1" })], "refusal");
    await expect(processCapture(env, captureId, request(), deps())).rejects.toThrow();
    expect(await statusOf(captureId)).toBe("failed");
    expect(await r2Has(key)).toBe(true);
    expect(await count("question_attempt")).toBe(0);
  });

  it("also fails cleanly, keeping the upload, when the page renderer throws", async () => {
    respond([q({ number: "1" })]);
    await expect(processCapture(env, captureId, request(), deps({ renderPages: async () => { throw new Error("no renderer"); } }))).rejects.toThrow("no renderer");
    expect(await statusOf(captureId)).toBe("failed");
    expect(await r2Has(key)).toBe(true);
  });

  it("leaves nothing half-recorded when a later question fails, so a retry cannot duplicate the earlier ones", async () => {
    // Force question 2 to fail at the database after question 1 has landed.
    respond([q({ number: "1", statementCodes: [CODE_A] }), q({ number: "2", marksAvailable: 1, marksAwarded: 1 })]);
    await db.prepare("CREATE TRIGGER boom BEFORE INSERT ON question_attempt WHEN NEW.marks_available = 1 BEGIN SELECT RAISE(ABORT, 'boom'); END").run();
    try {
      await expect(processCapture(env, captureId, request(), deps())).rejects.toThrow();
    } finally {
      await db.prepare("DROP TRIGGER boom").run();
    }
    expect(await statusOf(captureId)).toBe("failed");
    expect(await count("question_attempt")).toBe(0);
    expect(await count("attempt_statement")).toBe(0);
    expect(await r2Has(key)).toBe(true);
    // Retry from failed works and records each question exactly once.
    respond([q({ number: "1", statementCodes: [CODE_A] }), q({ number: "2", marksAvailable: 1, marksAwarded: 1 })]);
    const { pendingIds } = await processCapture(env, captureId, request(), deps());
    expect(pendingIds).toHaveLength(2);
    expect(await count("question_attempt")).toBe(2);
  });

  it("refuses to process a capture twice, so questions are never recorded twice", async () => {
    goodPaper();
    await processCapture(env, captureId, request(), deps());
    const f = goodPaper();
    await expect(processCapture(env, captureId, request(), deps())).rejects.toThrow(/already/);
    expect(f).not.toHaveBeenCalled();
    expect(await count("question_attempt")).toBe(3);
  });

  it("fails an unknown paper code before spending a Claude call", async () => {
    const f = goodPaper();
    await expect(processCapture(env, captureId, request({ paperCode: "NOPE/01" }), deps())).rejects.toThrow(/unknown exam paper/);
    expect(f).not.toHaveBeenCalled();
    expect(await statusOf(captureId)).toBe("failed");
  });
});

describe("completeness", () => {
  it("passes exam_paper.max_marks to the check and carries the mismatch to the caller", async () => {
    goodPaper(); // marks sum to 6, J277/01 is out of 80
    const r = await processCapture(env, captureId, request(), deps());
    expect(r.totalMarksMismatch).toEqual({ expected: 80, actual: 6 });
    expect(r.pendingIds).toHaveLength(3); // flagged, not blocked
  });

  it("raises no flag when the marks sum to the paper total", async () => {
    respond([q({ number: "1", marksAvailable: 80, marksAwarded: 40, statementCodes: [CODE_A], losses: [] })]);
    const r = await processCapture(env, captureId, request(), deps());
    expect(r.totalMarksMismatch).toBeUndefined();
  });

  it("reports questions the model could not map to a statement", async () => {
    goodPaper();
    expect((await processCapture(env, captureId, request(), deps())).unmappedQuestions).toEqual(["2"]);
  });
});

describe("timestamps", () => {
  it("gives every question of the paper the same full-ISO instant with time of day", async () => {
    goodPaper();
    await processCapture(env, captureId, request(), deps());
    const dates = (await db.prepare("SELECT DISTINCT date FROM question_attempt").all<{ date: string }>()).results.map((r) => r.date);
    expect(dates).toEqual(["2027-01-15T10:20:30.000Z"]);
  });

  it("defaults to the real clock, still full ISO", async () => {
    goodPaper();
    await processCapture(env, captureId, request(), { renderPages: async () => ["/9j/AAAA"] });
    const d = (await db.prepare("SELECT date FROM question_attempt LIMIT 1").first<{ date: string }>())!.date;
    expect(d).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });
});

describe("attribution", () => {
  it("marks only the statement that lost marks as incorrect", async () => {
    goodPaper();
    await processCapture(env, captureId, request(), deps());
    const rows = (await db.prepare(
      `SELECT s.code, a.correct FROM attempt_statement a JOIN spec_statement s ON s.id = a.statement_id
         JOIN question_attempt qa ON qa.id = a.question_attempt_id JOIN question qu ON qu.id = qa.question_id
        WHERE qu.number = '1a' ORDER BY s.code`).all<{ code: string; correct: number }>()).results;
    expect(rows).toEqual([{ code: "1.1.1", correct: 0 }, { code: "1.1.2", correct: 1 }]);
  });

  it("does not credit statements when marks were lost but the model named no loss", async () => {
    respond([q({ number: "1", marksAvailable: 2, marksAwarded: 0, statementCodes: [CODE_A, CODE_B], losses: [] })]);
    await processCapture(env, captureId, request(), deps());
    expect((await db.prepare("SELECT correct FROM attempt_statement").all<{ correct: number }>()).results.map((r) => r.correct)).toEqual([0, 0]);
  });

  it("tolerates a model that reports more losses than marks lost", async () => {
    respond([q({ number: "1", marksAvailable: 2, marksAwarded: 1, statementCodes: [CODE_A], losses: [
      { statementCode: CODE_A, errorCategory: "spag", explanation: "x" }, { statementCode: CODE_A, errorCategory: "spag", explanation: "y" } ] })]);
    await processCapture(env, captureId, request(), deps());
    expect(await count("mark_loss")).toBe(1);
  });

  it("reuses one paper row across captures of the same paper", async () => {
    goodPaper();
    await processCapture(env, captureId, request(), deps());
    await workerEnv.SCRIPTS.put(key + "2", new TextEncoder().encode("%PDF-1.7 two"));
    const ins = await db.prepare("INSERT INTO capture (r2_key, subject, uploaded_at, status) VALUES (?, 'cs', 'x', 'pending')").bind(key + "2").run();
    goodPaper();
    await processCapture(env, ins.meta.last_row_id, request(), deps());
    expect(await count("paper")).toBe(1);
  });
});
