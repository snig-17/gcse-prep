import { env as workerEnv } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listPending } from "../src/db/attempts";
import { getMastery, listMastery } from "../src/db/mastery";
import { processCapture, type CaptureDeps, type CaptureRequest } from "../src/routes/capture";
import { seedErrorCategories, seedExamPapers, seedStatements } from "../seed/seed";
import { pinClock } from "./helpers/clock";

const db = workerEnv.DB;
const env = { DB: db, SCRIPTS: workerEnv.SCRIPTS, ANTHROPIC_API_KEY: "test-key" };

const MARK_SCHEME_SENTINEL = "MS-SENTINEL-7f3a award 1 mark for 'cache'";
const QUESTION_SENTINEL = "QTEXT-SENTINEL-91bc: State two uses of cache";
const EXPLANATION_SENTINEL = "EXPL-SENTINEL-55de the student wrote nothing about cache";

const J277_01 = "J277/01"; // seeded exam_paper, max_marks 80
const request = (o: Partial<CaptureRequest> = {}): CaptureRequest => ({ paperCode: J277_01, series: "2024-06", markSchemeText: MARK_SCHEME_SENTINEL, ...o });
// Her timeline, not today's date: these fixtures are dated in spring 2027 and an attempt may
// not be future-dated (helpers/clock.ts says why).
pinClock("2027-01-15T10:20:30.000Z");

const NOW = new Date("2027-01-15T10:20:30.000Z");
const deps = (o: Partial<CaptureDeps> = {}): CaptureDeps => ({ now: () => NOW, ...o });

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

const TABLES = ["draft_level", "draft_mark_point", "mark_loss", "mark_reading", "attempt_statement", "question_attempt", "question", "paper", "mastery", "capture", "error_category", "exam_paper", "spec_statement"];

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

  it("fails, keeping the upload and spending no API call, when the bytes are not a PDF", async () => {
    const f = respond([q({ number: "1" })]);
    await workerEnv.SCRIPTS.put(key, new TextEncoder().encode("PK\u0003\u0004 not a pdf"));
    await expect(processCapture(env, captureId, request(), deps())).rejects.toThrow(/not a PDF/);
    expect(f).not.toHaveBeenCalled();
    expect(await statusOf(captureId)).toBe("failed");
    expect(await r2Has(key)).toBe(true);
  });

  it("fails with a clear error naming the real limit when the PDF is too big to send, without reading it or calling the API", async () => {
    const f = respond([q({ number: "1" })]);
    const big = new Uint8Array(23 * 1024 * 1024);
    big.set(new TextEncoder().encode("%PDF-1.7"), 0);
    await workerEnv.SCRIPTS.put(key, big);
    await expect(processCapture(env, captureId, request(), deps())).rejects.toThrow(/at most 22MB/);
    expect(f).not.toHaveBeenCalled();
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
    await processCapture(env, captureId, request());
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

describe("the PDF goes to the model as a native document block", () => {
  it("sends the exact bytes, base64, as a document block before the text block, with no PDF data in system", async () => {
    const f = goodPaper();
    await processCapture(env, captureId, request(), deps());
    expect(f).toHaveBeenCalledTimes(1);
    const c = lastBody.messages[0].content;
    const docAt = c.findIndex((b: any) => b.type === "document");
    const textAt = c.findIndex((b: any) => b.type === "text");
    expect(docAt).toBe(0);
    expect(docAt).toBeLessThan(textAt);
    expect(c[docAt].source.media_type).toBe("application/pdf");
    expect(atob(c[docAt].source.data)).toBe("%PDF-1.7 fake");
    expect(JSON.stringify(lastBody.system)).not.toContain(c[docAt].source.data);
    expect(c.some((b: any) => b.type === "image")).toBe(false);
  });

  it("encodes a multi-megabyte PDF without blowing the stack, and round-trips it", async () => {
    goodPaper();
    const bytes = new Uint8Array(6 * 1024 * 1024).map((_, i) => (i * 7 + 3) & 255);
    bytes.set(new TextEncoder().encode("%PDF-1.7"), 0);
    await workerEnv.SCRIPTS.put(key, bytes);
    await processCapture(env, captureId, request(), deps());
    const data: string = lastBody.messages[0].content[0].source.data;
    expect(data.length).toBe(Math.ceil(bytes.length / 3) * 4);
    const back = Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0));
    expect(back.length).toBe(bytes.length);
    expect(back[1_000_003]).toBe(bytes[1_000_003]);
  });

  it("upload refuses anything the diagnosis could never accept (22MB cap)", async () => {
    const { MAX_PDF_BYTES } = await import("../src/routes/upload");
    expect(MAX_PDF_BYTES).toBe(22 * 1024 * 1024);
    expect(Math.ceil((MAX_PDF_BYTES * 4) / 3)).toBeLessThan(32 * 1024 * 1024);
  });
});

describe("a run killed mid-flight", () => {
  const strand = async (startedAt: string | null, withDraft = true) => {
    await db.prepare("UPDATE capture SET status = 'processing', processing_started_at = ? WHERE id = ?").bind(startedAt, captureId).run();
    if (withDraft) {
      const paper = await db.prepare("INSERT INTO paper (subject, series, paper_code) VALUES ('J277','2024-06','J277/01')").run();
      const qu = await db.prepare("INSERT INTO question (paper_id, number, max_marks) VALUES (?, 'zz', 2)").bind(paper.meta.last_row_id).run();
      await db.prepare("INSERT INTO question_attempt (question_id, date, conditions, marks_available, marks_awarded, question_type, origin, capture_id) VALUES (?, '2027-01-15T10:00:00.000Z', 'closed_untimed', 2, 1, 'short', 'ai_pending', ?)").bind(qu.meta.last_row_id, captureId).run();
    }
  };

  it("is reclaimed after the TTL and its stranded drafts are removed first, so nothing duplicates", async () => {
    await strand("2027-01-15T09:00:00.000Z"); // 80 minutes before NOW
    goodPaper();
    const { pendingIds } = await processCapture(env, captureId, request(), deps());
    expect(pendingIds).toHaveLength(3);
    expect(await count("question_attempt")).toBe(3);
    expect(await statusOf(captureId)).toBe("drafted");
  });

  it("reclaim never deletes an attempt the student has already confirmed, nor its evidence rows", async () => {
    await strand("2027-01-15T09:00:00.000Z");
    const qa = (await db.prepare("SELECT id FROM question_attempt").first<{ id: number }>())!.id;
    await db.prepare("UPDATE question_attempt SET origin = 'ai_confirmed' WHERE id = ?").bind(qa).run();
    const st = (await db.prepare("SELECT id FROM spec_statement LIMIT 1").first<{ id: number }>())!.id;
    await seedErrorCategories(db);
    const ec = (await db.prepare("SELECT id FROM error_category LIMIT 1").first<{ id: number }>())!.id;
    await db.prepare("INSERT INTO attempt_statement (question_attempt_id, statement_id, correct, applied) VALUES (?, ?, 0, 1)").bind(qa, st).run();
    await db.prepare("INSERT INTO mark_loss (question_attempt_id, statement_id, error_category_id) VALUES (?, ?, ?)").bind(qa, st, ec).run();
    goodPaper();
    await processCapture(env, captureId, request(), deps());
    expect(await originOf(qa)).toBe("ai_confirmed");
    expect(await count("attempt_statement WHERE question_attempt_id = " + qa)).toBe(1);
    expect(await count("mark_loss WHERE question_attempt_id = " + qa)).toBe(1);
  });

  it("is reclaimable when the start time was never recorded", async () => {
    await strand(null, false);
    goodPaper();
    await processCapture(env, captureId, request(), deps());
    expect(await statusOf(captureId)).toBe("drafted");
  });

  it("is NOT reclaimed while the TTL has not passed", async () => {
    await strand("2027-01-15T10:15:00.000Z", false); // 5 minutes before NOW
    const f = goodPaper();
    await expect(processCapture(env, captureId, request(), deps())).rejects.toThrow(/already/);
    expect(f).not.toHaveBeenCalled();
    expect(await statusOf(captureId)).toBe("processing");
  });
});

describe("drafts are linked to their capture", () => {
  it("stamps capture_id on every draft", async () => {
    goodPaper();
    const { pendingIds } = await processCapture(env, captureId, request(), deps());
    const rows = (await db.prepare("SELECT id, capture_id FROM question_attempt").all<{ id: number; capture_id: number }>()).results;
    expect(rows.map((r) => r.id).sort()).toEqual([...pendingIds].sort());
    expect(rows.every((r) => r.capture_id === captureId)).toBe(true);
  });

  it("cleanup removes only this capture's pending drafts, never a confirmed attempt or another capture's", async () => {
    goodPaper();
    await processCapture(env, captureId, request(), deps()); // drafted, capture_id = captureId
    await db.prepare("UPDATE question_attempt SET origin = 'ai_confirmed' WHERE id = (SELECT MIN(id) FROM question_attempt)").run();
    await workerEnv.SCRIPTS.put(key + "b", new TextEncoder().encode("%PDF-1.7 b"));
    const other = (await db.prepare("INSERT INTO capture (r2_key, subject, uploaded_at, status) VALUES (?, 'cs', 'x', 'pending')").bind(key + "b").run()).meta.last_row_id;
    respond([q({ number: "9" })]);
    await db.prepare("CREATE TRIGGER boom BEFORE INSERT ON question_attempt WHEN NEW.capture_id = " + other + " BEGIN SELECT RAISE(ABORT, 'boom'); END").run();
    try {
      await expect(processCapture(env, other, request(), deps())).rejects.toThrow();
    } finally {
      await db.prepare("DROP TRIGGER boom").run();
    }
    expect(await count("question_attempt WHERE capture_id = " + captureId)).toBe(3); // untouched
    expect(await count("question_attempt WHERE origin = 'ai_confirmed'")).toBe(1);
  });

  it("does not swallow a failed cleanup: the caller sees both errors, and a retry still ends clean", async () => {
    respond([q({ number: "1", statementCodes: [CODE_A] }), q({ number: "2", marksAvailable: 1, marksAwarded: 1 })]);
    await db.prepare("CREATE TRIGGER boom BEFORE INSERT ON question_attempt WHEN NEW.marks_available = 1 BEGIN SELECT RAISE(ABORT, 'boom'); END").run();
    await db.prepare("CREATE TRIGGER nodel BEFORE DELETE ON question_attempt BEGIN SELECT RAISE(ABORT, 'nodel'); END").run();
    let err: any;
    try {
      err = await processCapture(env, captureId, request(), deps()).then(() => null, (e) => e);
    } finally {
      await db.prepare("DROP TRIGGER boom").run();
      await db.prepare("DROP TRIGGER nodel").run();
    }
    expect(err).toBeInstanceOf(AggregateError);
    expect(await statusOf(captureId)).toBe("failed");
    expect(await count("question_attempt")).toBe(1); // the stranded draft really is still there
    respond([q({ number: "1", statementCodes: [CODE_A] }), q({ number: "2", marksAvailable: 1, marksAwarded: 1 })]);
    await processCapture(env, captureId, request(), deps());
    expect(await count("question_attempt")).toBe(2); // claim-time discard removed the stranded one
  });
});

describe("question numbers hold the real shape only", () => {
  it.each(["1", "1a", "1(a)", "12 (b)(ii)", "4(c)(iv)", "3.2a", "01.1", "1.", "Q1", "1 (a) (i)"])("accepts %s", async (number) => {
    respond([q({ number })]);
    await processCapture(env, captureId, request(), deps());
    expect(await count("question WHERE number = '" + number + "'")).toBe(1);
  });
  it.each(["Explain", "1abcd", "State two", "1(a)(i)(ii)(x)", "3.2.1.4"])("refuses %s (and fails the capture only if nothing else is usable)", async (number) => {
    respond([q({ number })]);
    await expect(processCapture(env, captureId, request(), deps())).rejects.toThrow(/no usable question number/);
    expect(await count("question_attempt")).toBe(0);
  });

  it("skips one implausible question instead of failing the paper, reporting its shape but not its text", async () => {
    respond([q({ number: "1a", marksAvailable: 2 }), q({ number: QUESTION_SENTINEL, marksAvailable: 3, marksAwarded: 3 }), q({ number: "2", marksAvailable: 1, marksAwarded: 1 })]);
    const r = await processCapture(env, captureId, request(), deps());
    expect(r.pendingIds).toHaveLength(2);
    expect(r.skippedQuestions).toEqual([{ position: 2, shape: expect.stringMatching(/^\d+ chars: \d+ digits, \d+ letters$/) }]);
    expect(JSON.stringify(r)).not.toContain("QTEXT-SENTINEL");
    expect(await statusOf(captureId)).toBe("drafted");
    expect(await dumpAllText(db)).not.toContain("QTEXT-SENTINEL");
    expect(r.totalMarksMismatch).toBeDefined(); // the skipped question's marks are not hidden
  });

  it("tells the model the number format it will be held to", async () => {
    respond([q({ number: "1" })]);
    await processCapture(env, captureId, request(), deps());
    expect(lastBody.system[0].text).toMatch(/printed number only/);
    expect(lastBody.system[0].text).toContain("3.2a");
    expect(lastBody.system[0].text).toContain("01.1");
  });
});

describe("paper rows", () => {
  it("cannot be duplicated: unique on (subject, series, paper_code)", async () => {
    await db.prepare("INSERT INTO paper (subject, series, paper_code) VALUES ('J277','2024-06','J277/01')").run();
    await expect(db.prepare("INSERT INTO paper (subject, series, paper_code) VALUES ('J277','2024-06','J277/01')").run()).rejects.toThrow();
  });
});

describe("a run can only finalise the claim it holds", () => {
  // Run A is stalled inside its Claude call; meanwhile run B reclaims the capture and records a draft.
  const reclaimedByB = () => {
    const base = respond([q({ number: "1", statementCodes: [CODE_A] }), q({ number: "2" })]);
    vi.stubGlobal("fetch", vi.fn(async (u: any, init: any) => {
      await db.prepare("UPDATE capture SET processing_started_at = '2027-01-15T10:30:00.000Z' WHERE id = ?").bind(captureId).run();
      const paper = (await db.prepare("INSERT INTO paper (subject, series, paper_code) VALUES ('J277','other','J277/01')").run()).meta.last_row_id;
      const qu = (await db.prepare("INSERT INTO question (paper_id, number, max_marks) VALUES (?, 'B1', 2)").bind(paper).run()).meta.last_row_id;
      await db.prepare("INSERT INTO question_attempt (question_id, date, conditions, marks_available, marks_awarded, question_type, origin, capture_id) VALUES (?, '2027-01-15T10:30:00.000Z', 'closed_untimed', 2, 2, 'short', 'ai_pending', ?)").bind(qu, captureId).run();
      return base(u, init);
    }));
  };

  it("A stops, does not erase B's drafts, and does not touch the status B holds", async () => {
    reclaimedByB();
    await expect(processCapture(env, captureId, request(), deps())).rejects.toThrow(/reclaimed by another run/);
    expect(await count("question_attempt")).toBe(1); // B's draft only: A wrote nothing and deleted nothing
    expect((await db.prepare("SELECT number FROM question").all<{ number: string }>()).results.map((r) => r.number)).toContain("B1");
    expect(await statusOf(captureId)).toBe("processing");
    expect((await db.prepare("SELECT processing_started_at p FROM capture WHERE id = ?").bind(captureId).first<{ p: string }>())!.p).toBe("2027-01-15T10:30:00.000Z");
  });

  it("loses the claim after its last draft: refuses to report drafted, and leaves B's status alone", async () => {
    respond([q({ number: "1", statementCodes: [CODE_A] })]);
    await db.prepare("CREATE TRIGGER steal AFTER INSERT ON question_attempt BEGIN UPDATE capture SET processing_started_at = '2027-01-15T10:30:00.000Z' WHERE id = NEW.capture_id; END").run();
    try {
      await expect(processCapture(env, captureId, request(), deps())).rejects.toThrow(/reclaimed by another run/);
    } finally {
      await db.prepare("DROP TRIGGER steal").run();
    }
    expect(await statusOf(captureId)).toBe("processing");
    expect((await db.prepare("SELECT processing_started_at p FROM capture WHERE id = ?").bind(captureId).first<{ p: string }>())!.p).toBe("2027-01-15T10:30:00.000Z");
  });
});

// ---- IMPORTANT 6 (final review): record WHEN the paper was sat, not when it was uploaded ----
// Design 7.6 has her sit timed papers on paper and upload later. With the upload instant as the
// attempt instant, two papers sat ten days apart but uploaded the same evening were minutes apart
// in the record, so the retention gap was silently refused and nothing could ever be `retained`.
describe("when the paper was sat", () => {
  it("uses the instant she gives, for every question of the paper", async () => {
    goodPaper();
    await processCapture(env, captureId, request({ satAt: "2027-01-05T12:00:00.000Z" }), deps());
    const dates = (await db.prepare("SELECT DISTINCT date FROM question_attempt").all<{ date: string }>()).results.map((r) => r.date);
    expect(dates).toEqual(["2027-01-05T12:00:00.000Z"]);
  });

  it("two papers sat ten days apart but uploaded together can certify retention", async () => {
    // Both uploads happen at NOW. Sat 2027-01-01 and 2027-01-11: ten days, over the 7-day gap.
    const sit = async (satAt: string) => {
      respond([q({ number: "1a", marksAvailable: 2, marksAwarded: 2, statementCodes: [CODE_A] })]);
      const k = `cs/${crypto.randomUUID()}.pdf`;
      await workerEnv.SCRIPTS.put(k, new TextEncoder().encode("%PDF-1.7 fake"));
      const ins = await db.prepare("INSERT INTO capture (r2_key, subject, uploaded_at, status) VALUES (?, 'cs', ?, 'pending')").bind(k, NOW.toISOString()).run();
      const ids = (await processCapture(env, ins.meta.last_row_id, request({ satAt, conditions: "closed_timed" }), deps())).pendingIds;
      for (const id of ids) await (await import("../src/db/attempts")).confirmAttempt(db, id);
    };
    await sit("2027-01-01T12:00:00.000Z");
    await sit("2027-01-11T12:00:00.000Z");
    const sid = (await db.prepare("SELECT id FROM spec_statement WHERE code = ?").bind(CODE_A).first<{ id: number }>())!.id;
    expect((await getMastery(db, sid)).state).toBe("retained");
  });

  it("the same two papers uploaded without a sitting date are minutes apart, and are not retention", async () => {
    const sit = async () => {
      respond([q({ number: "1a", marksAvailable: 2, marksAwarded: 2, statementCodes: [CODE_A] })]);
      const k = `cs/${crypto.randomUUID()}.pdf`;
      await workerEnv.SCRIPTS.put(k, new TextEncoder().encode("%PDF-1.7 fake"));
      const ins = await db.prepare("INSERT INTO capture (r2_key, subject, uploaded_at, status) VALUES (?, 'cs', ?, 'pending')").bind(k, NOW.toISOString()).run();
      const ids = (await processCapture(env, ins.meta.last_row_id, request({ conditions: "closed_timed" }), deps())).pendingIds;
      for (const id of ids) await (await import("../src/db/attempts")).confirmAttempt(db, id);
    };
    await sit();
    await sit();
    const sid = (await db.prepare("SELECT id FROM spec_statement WHERE code = ?").bind(CODE_A).first<{ id: number }>())!.id;
    expect((await getMastery(db, sid)).state).toBe("correct");
  });
});
