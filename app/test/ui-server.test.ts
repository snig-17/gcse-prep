// Server-side rules around the UI: production seeding, rejecting drafts, error handling,
// the page being served, and the confirm payload round-tripping through the real endpoint.
import { SELF, env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureSeeded } from "../seed/bootstrap";
import { recordAttempt } from "../src/db/attempts";
import { buildConfirmEdits, buildLevelConfirmEdits } from "../public/logic.js";
import { mockDiagnosis } from "./helpers/claude-mock";
import { pinClock } from "./helpers/clock";

const TABLES = ["draft_level", "draft_mark_point", "mark_loss", "mark_reading", "attempt_statement", "question_attempt", "question", "paper", "mastery", "capture", "error_category", "exam_paper", "spec_statement"];
// Her timeline, not today's date: these fixtures are dated in spring 2027 and an attempt may
// not be future-dated (helpers/clock.ts says why).
pinClock("2027-01-20T12:00:00.000Z");

const PDF = new TextEncoder().encode("%PDF-1.7 fake");
const api = (path: string, init?: RequestInit) => SELF.fetch(`https://app.test${path}`, init);
const postJson = (path: string, body: unknown) => api(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const one = async <T>(sql: string, ...b: unknown[]) => (await env.DB.prepare(sql).bind(...b).first<T>())!;

async function seededCapture(): Promise<{ captureId: number; codes: string[] }> {
  await ensureSeeded(env.DB);
  const key = `4bi1/${crypto.randomUUID()}.pdf`;
  await env.SCRIPTS.put(key, PDF);
  const ins = await env.DB.prepare("INSERT INTO capture (r2_key, subject, uploaded_at, status) VALUES (?, '4bi1', ?, 'pending')").bind(key, "2027-01-15T09:00:00.000Z").run();
  const { results } = await env.DB.prepare("SELECT code FROM spec_statement WHERE subject = '4BI1' ORDER BY id LIMIT 3").all<{ code: string }>();
  return { captureId: ins.meta.last_row_id, codes: results.map((r) => r.code) };
}
const process = (id: number, o: Record<string, unknown> = {}) =>
  postJson(`/api/captures/${id}/process`, { paperCode: "4BI1/1B", series: "2024-06", markSchemeText: "ms", ...o });

beforeEach(async () => {
  for (const t of TABLES) await env.DB.prepare(`DELETE FROM ${t}`).run();
});
afterEach(() => vi.unstubAllGlobals());

describe("carried item 1: production seeding is wired", () => {
  it("the first request to an empty database seeds the spine, the papers and the categories", async () => {
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM spec_statement")).n).toBe(0);
    const r = await api("/api/coverage");
    expect(r.status).toBe(200);
    const body = await r.json<Record<string, { statements: number }>>();
    expect(Object.keys(body).sort()).toEqual(["4BI1", "4CH1", "4PH1", "J277"]);
    expect(Object.values(body).reduce((n, s) => n + s.statements, 0)).toBe(642);
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM exam_paper")).n).toBeGreaterThan(10);
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM error_category")).n).toBeGreaterThan(5);
  });
  it("a capture against a freshly deployed instance gets past 'unknown exam paper'", async () => {
    const { captureId, codes } = await seededCapture();
    mockDiagnosis([{ number: "1", statementCodes: [codes[0]] }]);
    const r = await process(captureId);
    expect(r.status).toBe(200);
  });
  it("re-seeding never reverts a corrected, verified exam date", async () => {
    await ensureSeeded(env.DB);
    await env.DB.prepare("UPDATE exam_paper SET date = '2027-05-12', verified = 1 WHERE paper_code = 'J277/01'").run();
    await env.DB.prepare("DELETE FROM exam_paper WHERE paper_code = '4PH1/2P'").run();
    await ensureSeeded(env.DB, { refresh: true }); // the nightly cron's mode: adds what is missing, overwrites nothing
    const row = await one<{ date: string; verified: number }>("SELECT date, verified FROM exam_paper WHERE paper_code = 'J277/01'");
    expect(row).toEqual({ date: "2027-05-12", verified: 1 });
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM exam_paper WHERE paper_code = '4PH1/2P'")).n).toBe(1);
  });
  it("is idempotent: a second run adds nothing", async () => {
    await ensureSeeded(env.DB);
    const again = await ensureSeeded(env.DB);
    expect(again).toEqual({ statements: 0, examPapers: 0 });
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM spec_statement")).n).toBe(642);
  });
  it("the nightly refresh restores a corrupted statement text without duplicating the spine", async () => {
    await ensureSeeded(env.DB);
    const before = await one<{ id: number; text: string }>("SELECT id, text FROM spec_statement ORDER BY id LIMIT 1");
    await env.DB.prepare("UPDATE spec_statement SET text = 'stale' WHERE id = ?").bind(before.id).run();
    await ensureSeeded(env.DB, { refresh: true });
    expect((await one<{ text: string }>("SELECT text FROM spec_statement WHERE id = ?", before.id)).text).toBe(before.text);
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM spec_statement")).n).toBe(642);
  });
  it("leaves a populated database alone on a normal request", async () => {
    await env.DB.prepare("INSERT INTO spec_statement (subject, code, text, topic_path) VALUES ('4BI1', 'x', 'only', 't')").run();
    await api("/api/coverage");
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM spec_statement")).n).toBe(1);
  });
});

describe("carried item 2: a draft can be rejected, and only a draft", () => {
  async function drafted() {
    const { captureId, codes } = await seededCapture();
    mockDiagnosis([
      { number: "1", marksAvailable: 3, marksAwarded: 1, statementCodes: [codes[0]], losses: [{ statementCode: codes[0], errorCategory: "missing_unit" }] },
      { number: "2", statementCodes: [codes[1]] },
    ]);
    await process(captureId);
    return (await (await api("/api/pending")).json<any[]>());
  }
  it("removes the draft and every child row, and leaves mastery alone", async () => {
    const [d, other] = await drafted();
    const r = await postJson(`/api/pending/${d.id}/reject`, {});
    expect(r.status).toBe(200);
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM question_attempt WHERE id = ?", d.id)).n).toBe(0);
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM mark_loss WHERE question_attempt_id = ?", d.id)).n).toBe(0);
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM attempt_statement WHERE question_attempt_id = ?", d.id)).n).toBe(0);
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM mastery")).n).toBe(0);
    expect((await (await api("/api/pending")).json<any[]>()).map((p) => p.id)).toEqual([other.id]);
  });
  it("refuses a confirmed attempt and deletes nothing", async () => {
    const [d] = await drafted();
    expect((await postJson(`/api/pending/${d.id}/confirm`, { edits: buildConfirmEdits(d, [true, true, true]) })).status).toBe(200);
    const r = await postJson(`/api/pending/${d.id}/reject`, {});
    expect(r.status).toBe(400);
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM question_attempt WHERE id = ?", d.id)).n).toBe(1);
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM mark_reading WHERE question_attempt_id = ?", d.id)).n).toBeGreaterThan(0);
  });
  it("a double reject and an unknown id are rejected, not crashes", async () => {
    const [d] = await drafted();
    expect((await postJson(`/api/pending/${d.id}/reject`, {})).status).toBe(200);
    expect((await postJson(`/api/pending/${d.id}/reject`, {})).status).toBe(400);
    expect((await postJson(`/api/pending/999999/reject`, {})).status).toBe(400);
    expect((await postJson(`/api/pending/abc/reject`, {})).status).toBe(400);
  });
});

describe("carried item 12: the confirm payload from the UI restores a statement end to end", () => {
  it("losses alone leave it incorrect; the UI's losses plus statements restore it", async () => {
    const { captureId, codes } = await seededCapture();
    mockDiagnosis([{ number: "1", marksAvailable: 2, marksAwarded: 1, statementCodes: [codes[0]], losses: [{ statementCode: codes[0], errorCategory: "missing_unit" }] }]);
    await process(captureId);
    const [d] = await (await api("/api/pending")).json<any[]>();
    const stmtId = d.statements[0].statementId;
    const correctOf = async () => (await one<{ correct: number }>("SELECT correct FROM attempt_statement WHERE question_attempt_id = ? AND statement_id = ?", d.id, stmtId)).correct;

    // The trap: losses only. The draft's own (incorrect) statement result survives.
    const trap = await postJson(`/api/pending/${d.id}/confirm`, { edits: { marksAwarded: 2, losses: [] } });
    expect(trap.status).toBe(200);
    expect(await correctOf()).toBe(0);
  });
  it("the UI's payload restores it", async () => {
    const { captureId, codes } = await seededCapture();
    mockDiagnosis([{ number: "1", marksAvailable: 2, marksAwarded: 1, statementCodes: [codes[0]], losses: [{ statementCode: codes[0], errorCategory: "missing_unit" }] }]);
    await process(captureId);
    const [d] = await (await api("/api/pending")).json<any[]>();
    const r = await postJson(`/api/pending/${d.id}/confirm`, { edits: buildConfirmEdits(d, [true, true]) });
    expect(r.status).toBe(200);
    expect((await one<{ correct: number }>("SELECT correct FROM attempt_statement WHERE question_attempt_id = ?", d.id)).correct).toBe(1);
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM mark_loss WHERE question_attempt_id = ?", d.id)).n).toBe(0);
  });
});

describe("carried item 4: DiagnosisError text is never returned or logged", () => {
  it("a model-supplied sentinel in the error reaches neither the response nor the log", async () => {
    const { captureId } = await seededCapture();
    const SENTINEL = "LEAK-SENTINEL-4f2a the student's private answer text";
    mockDiagnosis([{ number: "1", statementCodes: [SENTINEL] }]); // DiagnosisError: unknown statement code "<SENTINEL>"
    const logged: string[] = [];
    for (const m of ["log", "error", "warn", "info"] as const) vi.spyOn(console, m).mockImplementation((...a) => void logged.push(a.map(String).join(" ")));
    const r = await process(captureId);
    vi.restoreAllMocks();
    expect(r.status).toBe(502);
    const text = await r.text();
    expect(text).not.toContain("LEAK-SENTINEL");
    expect(text).not.toMatch(/statement code/);
    expect(logged.join("\n")).not.toContain("LEAK-SENTINEL");
    // and the capture is left retryable, the upload kept
    expect((await one<{ status: string }>("SELECT status FROM capture WHERE id = ?", captureId)).status).toBe("failed");
    expect(await env.SCRIPTS.list()).toBeTruthy();
  });
});

describe("process endpoint contract", () => {
  it("returns the mismatch and the skipped shapes, never the text of a skipped number", async () => {
    const { captureId, codes } = await seededCapture();
    const PROSE = "Explain why the enzyme stops working at high temperature";
    mockDiagnosis([{ number: "1", statementCodes: [codes[0]] }, { number: PROSE, statementCodes: [codes[1]] }]);
    const r = await process(captureId);
    expect(r.status).toBe(200);
    const raw = await r.text();
    const body = JSON.parse(raw);
    expect(body.skippedQuestions).toHaveLength(1);
    expect(body.skippedQuestions[0].position).toBe(2);
    expect(raw).not.toContain("enzyme");
    expect(body.totalMarksMismatch).toEqual({ expected: 110, actual: 4 });
  });
  it("validates its input", async () => {
    const { captureId } = await seededCapture();
    expect((await process(captureId, { markSchemeText: "  " })).status).toBe(400);
    expect((await process(captureId, { paperCode: undefined })).status).toBe(400);
    expect((await process(captureId, { series: "../../x" })).status).toBe(400);
    expect((await process(captureId, { conditions: "cheating" })).status).toBe(400);
    expect((await process(captureId, { markSchemeText: "x".repeat(200_001) })).status).toBe(413);
    expect((await postJson("/api/captures/abc/process", {})).status).toBe(400);
  });
  it("an unknown paper is a 400 with fixed text", async () => {
    const { captureId, codes } = await seededCapture();
    mockDiagnosis([{ number: "1", statementCodes: [codes[0]] }]);
    const r = await process(captureId, { paperCode: "ZZZ/9" });
    expect(r.status).toBe(400);
  });
  it("lists uploads still to be marked and the papers to pick from", async () => {
    const { captureId } = await seededCapture();
    expect(await (await api("/api/captures")).json()).toEqual([expect.objectContaining({ id: captureId, status: "pending" })]);
    const papers = await (await api("/api/papers")).json<any[]>();
    expect(papers.find((p) => p.paperCode === "4BI1/1B")).toEqual({ subject: "4BI1", paperCode: "4BI1/1B", maxMarks: 110 });
    // only subjects with a spine can be marked, so only those are offered
    expect(papers).toHaveLength(8);
    expect(papers.some((p) => p.subject === "0992" || p.subject === "1HI0")).toBe(false);
  });
});

describe("the page and the Worker", () => {
  // The harness routes SELF straight to the Worker (the platform's asset routing sits in front of
  // it in production), so static files are checked through the assets binding.
  it("the three screens' files are published by the assets config", async () => {
    const assets = (env as any).ASSETS as Fetcher;
    const home = await assets.fetch("https://app.test/");
    expect(home.status).toBe(200);
    expect(await home.text()).toContain("GCSE revision");
    for (const f of ["/app.js", "/logic.js", "/style.css"]) expect((await assets.fetch(`https://app.test${f}`)).status).toBe(200);
  });
  it("/api/* reaches the Worker and answers JSON", async () => {
    const today = await api("/api/today");
    expect(today.headers.get("content-type")).toMatch(/json/);
  });
  it("Today carries datesUnverified for seeded, unverified Pearson dates", async () => {
    const r = await api("/api/today?minutes=60");
    const { items } = await r.json<{ items: any[] }>();
    expect(items.length).toBeGreaterThan(0);
    expect(items.some((i) => i.datesUnverified === true)).toBe(true);
  });
  it("coverage exposes the next exam separately from the plan end", async () => {
    const cov = await (await api("/api/coverage")).json<any>();
    expect(cov["J277"].nextExam).toEqual(expect.objectContaining({ verified: false }));
    expect(cov["J277"].planEnd).not.toBe(cov["J277"].nextExam.date);
  });
});

// ---- review round: mark points, notices on reload, teacher marks ----------------------------------
const dump = async () => {
  const tables = (await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'").all<{ name: string }>()).results;
  let out = "";
  for (const t of tables) out += JSON.stringify((await env.DB.prepare(`SELECT * FROM "${t.name}"`).all()).results) + "\n";
  return out;
};

describe("mark-point wording lives with the pending draft only", () => {
  async function drafted() {
    const { captureId, codes } = await seededCapture();
    mockDiagnosis([
      { number: "1", marksAvailable: 3, marksAwarded: 2, statementCodes: [codes[0], codes[1]],
        markPoints: [
          { text: "MP-ALPHA collisions are more frequent", statementCode: codes[0], errorCategory: "described_not_explained" },
          { text: "MP-BETA gives the unit", statementCode: codes[1], errorCategory: "missing_unit" },
          { text: "MP-GAMMA uses the table", statementCode: codes[1], errorCategory: "data_not_quoted" },
        ] },
      { number: "2" },
    ]);
    await process(captureId);
    return { codes, pending: await (await api("/api/pending")).json<any[]>() };
  }
  it("is stored with the draft and served to the tick list", async () => {
    const { pending } = await drafted();
    expect(pending[0].markPoints.map((p: any) => p.text)).toEqual(["MP-ALPHA collisions are more frequent", "MP-BETA gives the unit", "MP-GAMMA uses the table"]);
    expect(pending[0].markPoints[1]).toEqual(expect.objectContaining({ errorCategory: "missing_unit" }));
    expect(await dump()).toContain("MP-ALPHA");
  });
  it("is deleted on confirm: nothing of it survives anywhere", async () => {
    const { pending } = await drafted();
    for (const d of pending) await postJson(`/api/pending/${d.id}/confirm`, { edits: buildConfirmEdits(d, d.markPoints.length ? d.markPoints.map(() => true) : [true, true]) });
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM draft_mark_point")).n).toBe(0);
    expect(await dump()).not.toMatch(/MP-ALPHA|MP-BETA|MP-GAMMA|MP-WORDING/);
  });
  it("is deleted on reject", async () => {
    const { pending } = await drafted();
    for (const d of pending) await postJson(`/api/pending/${d.id}/reject`, {});
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM draft_mark_point")).n).toBe(0);
    expect(await dump()).not.toMatch(/MP-ALPHA|MP-WORDING/);
  });
  it("tick identity reaches the database: the unticked point's statement takes the loss", async () => {
    const { pending, codes } = await drafted();
    const d = pending[0];
    const r = await postJson(`/api/pending/${d.id}/confirm`, { edits: buildConfirmEdits(d, [true, false, true]) });
    expect(r.status).toBe(200);
    const loss = await one<{ code: string; key: string }>(
      "SELECT s.code, ec.key FROM mark_loss ml JOIN spec_statement s ON s.id = ml.statement_id JOIN error_category ec ON ec.id = ml.error_category_id WHERE ml.question_attempt_id = ?", d.id);
    expect(loss).toEqual({ code: codes[1], key: "missing_unit" });
    const marks = await one<{ marks_awarded: number }>("SELECT marks_awarded FROM question_attempt WHERE id = ?", d.id);
    expect(marks.marks_awarded).toBe(2);
  });
  it("asks the model for it, and a malformed point is a diagnosis failure, never a leak", async () => {
    const { captureId } = await seededCapture();
    const f = mockDiagnosis([{ number: "1", markPoints: [{ text: "x", statementCode: "NOPE-LEAK-9", errorCategory: "spag" }] }]);
    const r = await process(captureId);
    const sent = JSON.parse((f.mock.calls[0] as any)[1].body);
    expect(sent.output_config.format.schema.properties.questions.items.required).toContain("markPoints");
    expect(JSON.stringify(sent.system)).toMatch(/markPoints/);
    expect(r.status).toBe(502);
    expect(await r.text()).not.toContain("NOPE-LEAK");
  });
  it("trims a model that over-reports points to the marks available", async () => {
    const { captureId } = await seededCapture();
    const pts = Array.from({ length: 5 }, (_, i) => ({ text: `p${i}`, statementCode: "", errorCategory: "spag" }));
    mockDiagnosis([{ number: "1", marksAvailable: 2, markPoints: pts }]);
    await process(captureId);
    const [d] = await (await api("/api/pending")).json<any[]>();
    expect(d.markPoints).toHaveLength(2);
  });
});

describe("capture discard also removes the wording", () => {
  it("a retry after failure clears the earlier run's mark points before drafting again", async () => {
    const { captureId, codes } = await seededCapture();
    const pt = (t: string) => ({ text: t, statementCode: codes[0], errorCategory: "spag" });
    mockDiagnosis([{ number: "1", statementCodes: [codes[0]], markPoints: [pt("OLD-RUN-WORDING a"), pt("OLD-RUN-WORDING b")] }]);
    expect((await process(captureId)).status).toBe(200);
    await env.DB.prepare("UPDATE capture SET status = 'failed' WHERE id = ?").bind(captureId).run(); // as if a later step had failed
    mockDiagnosis([{ number: "1", statementCodes: [codes[0]], markPoints: [pt("NEW-RUN-WORDING a"), pt("NEW-RUN-WORDING b")] }]);
    expect((await process(captureId)).status).toBe(200);
    const d = await dump();
    expect(d).not.toContain("OLD-RUN-WORDING");
    expect(d).toContain("NEW-RUN-WORDING");
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM draft_mark_point")).n).toBe(2);
  });
});

describe("item 7 and 8 survive a lost response: notices come back with the drafts", () => {
  it("serves the mismatch and skipped shapes from storage, then drops them when the drafts are resolved", async () => {
    const { captureId, codes } = await seededCapture();
    const PROSE = "Explain why the enzyme stops working at high temperature";
    mockDiagnosis([{ number: "1", statementCodes: [codes[0]] }, { number: PROSE, statementCodes: [codes[1]] }]);
    await process(captureId); // ... and imagine the response never reached the tab
    const raw = await (await api("/api/pending/notices")).text();
    const notices = JSON.parse(raw);
    expect(notices).toHaveLength(1);
    expect(notices[0].captureId).toBe(captureId);
    expect(notices[0].totalMarksMismatch).toEqual({ expected: 110, actual: 4 });
    expect(notices[0].skippedQuestions).toEqual([{ position: 2, shape: expect.stringMatching(/chars/) }]);
    expect(raw).not.toContain("enzyme");
    for (const d of await (await api("/api/pending")).json<any[]>()) await postJson(`/api/pending/${d.id}/reject`, {});
    expect(await (await api("/api/pending/notices")).json()).toEqual([]);
  });
  // ---- IMPORTANT (open finding 4): the questionType doubt must reach her card and survive ----
  it("a question whose type the model contradicts is warned about, in the response and after a reload", async () => {
    const { captureId, codes } = await seededCapture();
    // A 16-marker the model labelled `short`, with 16 per-mark points AND level descriptors: the
    // bands are refused, and before the fix that was the end of it - 16 invented tick boxes and
    // no sign to her.
    mockDiagnosis([
      {
        number: "6", marksAvailable: 16, marksAwarded: 9, questionType: "short", statementCodes: [codes[0]],
        markPoints: Array.from({ length: 16 }, (_, i) => ({ text: `invented ${i + 1}`, statementCode: codes[0], errorCategory: "spag" })),
        levels: [{ level: 1, marksFrom: 1, marksTo: 8, text: "SECRET-DESCRIPTOR describes" }, { level: 2, marksFrom: 9, marksTo: 16, text: "SECRET-DESCRIPTOR judges" }],
      },
    ]);
    const body = await (await process(captureId)).json<any>();
    expect(body.questionTypeDoubts).toEqual([
      { number: "6", marksAvailable: 16, questionType: "short", kind: "bands_on_non_levels" },
    ]);
    // and it is stored with the capture, so a tab that was backgrounded mid-marking still shows it
    const raw = await (await api("/api/pending/notices")).text();
    expect(JSON.parse(raw)[0].questionTypeDoubts).toEqual(body.questionTypeDoubts);
    expect(raw).not.toContain("SECRET-DESCRIPTOR"); // numbers and shapes only, as every notice is
    // the refusal stands: a levels-labelled draft never gets both, and this one kept no bands
    const [d] = await (await api("/api/pending")).json<any[]>();
    expect(d.levels).toEqual([]);
    expect(d.markPoints).toHaveLength(16);
  });

  it("a capture with nothing to warn about still lists, with empty warnings", async () => {
    const { captureId, codes } = await seededCapture();
    // exactly the paper's 110 marks in one question
    mockDiagnosis([{ number: "1", marksAvailable: 110, marksAwarded: 100, statementCodes: [codes[0]], markPoints: [] }]);
    await process(captureId);
    const [n] = await (await api("/api/pending/notices")).json<any[]>();
    expect(n.totalMarksMismatch).toBeUndefined();
    expect(n.skippedQuestions).toEqual([]);
    expect(n.questionTypeDoubts).toEqual([]);
  });
});

describe("teacher's marks close the calibration loop", () => {
  async function confirmedThree() {
    const { captureId, codes } = await seededCapture();
    mockDiagnosis([
      { number: "1", marksAvailable: 6, marksAwarded: 6, questionType: "extended_levels", statementCodes: [codes[0]] },
      { number: "2", marksAvailable: 6, marksAwarded: 6, questionType: "extended_levels", statementCodes: [codes[1]] },
      { number: "3", marksAvailable: 6, marksAwarded: 6, questionType: "extended_levels", statementCodes: [codes[2]] },
    ]);
    await process(captureId);
    const pending = await (await api("/api/pending")).json<any[]>();
    const answersBefore = await (await api("/api/answers")).json<any[]>();
    expect(answersBefore).toEqual([]); // drafts are not answers
    // Levels answers: she picks a level (the top one here), never ticks six invented points.
    for (const d of pending) {
      expect(d.markPoints).toEqual([]);
      expect(d.levels.length).toBeGreaterThan(0);
      await postJson(`/api/pending/${d.id}/confirm`, { edits: buildLevelConfirmEdits(d, d.levels.length - 1) });
    }
    return await (await api("/api/answers")).json<any[]>();
  }
  it("lists confirmed answers and accepts a bounded teacher mark; three of them give a calibration figure", async () => {
    const answers = await confirmedThree();
    expect(answers).toHaveLength(3);
    // The top band of a 6-mark levels question is 5-6 marks, which records 5: her judgement of the
    // level, not a typed score and not the AI's reading.
    expect(answers[0]).toEqual(expect.objectContaining({ marksAvailable: 6, selfMarks: 5, teacherMarks: null, paperCode: "4BI1/1B", questionType: "extended_levels" }));
    expect((await (await api("/api/calibration")).json<any>()).bias).toBeNull();
    // above the marks available is refused
    expect((await postJson(`/api/attempts/${answers[0].attemptId}/teacher-reading`, { marks: 7 })).status).toBe(400);
    for (const a of answers) expect((await postJson(`/api/attempts/${a.attemptId}/teacher-reading`, { marks: 4 })).status).toBe(201);
    const bias = (await (await api("/api/calibration")).json<any>()).bias;
    expect(bias.sampleSize).toBe(3);
    expect(bias.meanGapPercent).toBeCloseTo(((5 - 4) / 6) * 100);
    expect((await (await api("/api/answers")).json<any[]>())[0].teacherMarks).toBe(4);
  });
});

// ---- CRITICAL 2 (final review): levels answers end to end (design 7.2a) ----
describe("a levels-marked answer never becomes a tick list", () => {
  const BANDS = [
    { level: 1, marksFrom: 1, marksTo: 8, text: "LEVEL-WORDING L1 simple statements" },
    { level: 2, marksFrom: 9, marksTo: 16, text: "LEVEL-WORDING L2 judgement against criteria" },
  ];
  async function draftedLevels() {
    const { captureId, codes } = await seededCapture();
    mockDiagnosis([
      { number: "6", marksAvailable: 16, marksAwarded: 11, questionType: "extended_levels", statementCodes: [codes[0]], levels: BANDS },
      { number: "1", marksAvailable: 3, marksAwarded: 2, questionType: "short", statementCodes: [codes[1]] },
    ]);
    expect((await process(captureId)).status).toBe(200);
    return { codes, pending: await (await api("/api/pending")).json<any[]>() };
  }

  it("is served with its bands and with NO mark points, while a short question keeps its tick list", async () => {
    const { pending } = await draftedLevels();
    const levels = pending.find((p) => p.questionNumber === "6")!;
    const short = pending.find((p) => p.questionNumber === "1")!;
    expect(levels.markPoints).toEqual([]);
    expect(levels.levels).toEqual([
      { idx: 0, level: 1, marksFrom: 1, marksTo: 8, text: "LEVEL-WORDING L1 simple statements" },
      { idx: 1, level: 2, marksFrom: 9, marksTo: 16, text: "LEVEL-WORDING L2 judgement against criteria" },
    ]);
    expect(short.markPoints).toHaveLength(3);
    expect(short.levels).toEqual([]);
  });

  it("even when the model insists on per-mark points for it, nothing reaches the tick list", async () => {
    const { captureId, codes } = await seededCapture();
    const invented = Array.from({ length: 16 }, (_, i) => ({ text: `INVENTED-POINT ${i}`, statementCode: codes[0], errorCategory: "spag" }));
    mockDiagnosis([{ number: "6", marksAvailable: 16, marksAwarded: 11, questionType: "extended_levels", statementCodes: [codes[0]], markPoints: invented, levels: BANDS }]);
    expect((await process(captureId)).status).toBe(200);
    const [d] = await (await api("/api/pending")).json<any[]>();
    expect(d.markPoints).toEqual([]);
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM draft_mark_point")).n).toBe(0);
    expect(await dump()).not.toContain("INVENTED-POINT");
  });

  it("the level she picks is what is recorded, and the AI's reading is not", async () => {
    const { pending } = await draftedLevels();
    const d = pending.find((p) => p.questionNumber === "6")!;
    const r = await postJson(`/api/pending/${d.id}/confirm`, { edits: buildLevelConfirmEdits(d, 0) });
    expect(r.status).toBe(200);
    const row = await one<{ marks_awarded: number; question_type: string }>("SELECT marks_awarded, question_type FROM question_attempt WHERE id = ?", d.id);
    expect(row).toEqual({ marks_awarded: 4, question_type: "extended_levels" }); // middle of band 1-8, not the AI's 11
    const self = await one<{ marks: number }>("SELECT marks FROM mark_reading WHERE question_attempt_id = ? AND source = 'self'", d.id);
    expect(self.marks).toBe(4);
    const ai = await one<{ marks: number }>("SELECT marks FROM mark_reading WHERE question_attempt_id = ? AND source = 'ai'", d.id);
    expect(ai.marks).toBe(11); // kept as a reading for calibration only
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM mark_loss WHERE question_attempt_id = ?", d.id)).n).toBe(0);
  });

  it("the descriptors are deleted on confirm and on reject, like the mark-point wording", async () => {
    const { pending } = await draftedLevels();
    const d = pending.find((p) => p.questionNumber === "6")!;
    await postJson(`/api/pending/${d.id}/confirm`, { edits: buildLevelConfirmEdits(d, 1) });
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM draft_level")).n).toBe(0);
    expect(await dump()).not.toContain("LEVEL-WORDING");

    const { pending: again } = await draftedLevels();
    for (const p of again) await postJson(`/api/pending/${p.id}/reject`, {});
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM draft_level")).n).toBe(0);
    expect(await dump()).not.toContain("LEVEL-WORDING");
  });

  it("recordAttempt refuses the two shapes that caused this: points on a levels answer, bands on a short one", async () => {
    await ensureSeeded(env.DB);
    const paperId = (await one<{ id: number }>("SELECT id FROM paper LIMIT 1").catch(() => null as any))
      ?? (await env.DB.prepare("INSERT INTO paper (subject, series, paper_code) VALUES ('4BI1','x','4BI1/1B') RETURNING id").first<{ id: number }>())!;
    const base = {
      paperId: paperId.id, questionNumber: "6", at: "2027-01-15T10:00:00.000Z", conditions: "closed_untimed" as const,
      marksAvailable: 16, marksAwarded: 8, origin: "ai_pending" as const,
    };
    await expect(recordAttempt(env.DB, {
      ...base, questionType: "extended_levels",
      markPoints: [{ text: "invented", statementId: null, errorCategory: "spag" }],
    })).rejects.toThrow(/level descriptors, never per-mark points/);
    await expect(recordAttempt(env.DB, {
      ...base, questionType: "short", marksAvailable: 4, marksAwarded: 2, levels: BANDS,
    })).rejects.toThrow(/extended_levels answers only/);
  });

  it("every levels answer is eligible for the teacher, agreement or not (design 7.2a)", async () => {
    const { pending } = await draftedLevels();
    const d = pending.find((p) => p.questionNumber === "6")!;
    // Level 2 records 12 against the AI's 11: a gap of one, which the old floor of two excluded.
    await postJson(`/api/pending/${d.id}/confirm`, { edits: buildLevelConfirmEdits(d, 1) });
    const body = await (await api("/api/escalations")).json<any>();
    expect(body.escalations.map((e: any) => e.attemptId)).toContain(d.id);
  });
});

describe("IMPORTANT 6: the Log form's sitting date reaches the attempt instant", () => {
  it("accepts a full-ISO sitting date and records it", async () => {
    const { captureId, codes } = await seededCapture();
    mockDiagnosis([{ number: "1", statementCodes: [codes[0]] }]);
    const sat = new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10) + "T12:00:00.000Z";
    const r = await process(captureId, { satAt: sat });
    expect(r.status).toBe(200);
    const d = await one<{ date: string }>("SELECT date FROM question_attempt LIMIT 1");
    expect(d.date).toBe(sat);
  });

  it("refuses a date-only value, a bare local time and a future date, and writes nothing", async () => {
    const { captureId, codes } = await seededCapture();
    mockDiagnosis([{ number: "1", statementCodes: [codes[0]] }]);
    const day = new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10);
    for (const satAt of [day, `${day}T12:00:00`, "", 20270105, new Date(Date.now() + 5 * 86_400_000).toISOString()]) {
      expect((await process(captureId, { satAt })).status, String(satAt)).toBe(400);
    }
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM question_attempt")).n).toBe(0);
  });

  // NIT: this route's own future check is what names the field she filled in. validate() bounds
  // the instant on every path (ruling R34c), so deleting the check here keeps the suite green -
  // but the refusal then arrives after the claim has been accepted and reads as a generic
  // attempt error instead of telling her which date is wrong.
  it("names satAt itself when the sitting date is in the future, and refuses before marking", async () => {
    const { captureId, codes } = await seededCapture();
    const f = mockDiagnosis([{ number: "1", statementCodes: [codes[0]] }]);
    const r = await process(captureId, { satAt: new Date(Date.now() + 5 * 86_400_000).toISOString() });
    expect(r.status).toBe(400);
    expect((await r.json<{ error: string }>()).error).toMatch(/^satAt is in the future/);
    expect(f, "the claim is refused before the paper is sent for marking").not.toHaveBeenCalled();
  });
});
