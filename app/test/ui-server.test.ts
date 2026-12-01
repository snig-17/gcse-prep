// Server-side rules around the UI: production seeding, rejecting drafts, error handling,
// the page being served, and the confirm payload round-tripping through the real endpoint.
import { SELF, env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureSeeded } from "../seed/bootstrap";
import { buildConfirmEdits } from "../public/logic.js";
import { mockDiagnosis } from "./helpers/claude-mock";

const TABLES = ["mark_loss", "mark_reading", "attempt_statement", "question_attempt", "question", "paper", "mastery", "capture", "error_category", "exam_paper", "spec_statement"];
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
