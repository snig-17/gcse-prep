// End to end through the real Worker: upload -> mark -> confirmation -> coverage.
// Nothing is seeded by the test: production seeding must populate an empty database itself.
import { SELF, env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildConfirmEdits, todayItemHtml } from "../public/logic.js";
import { mockDiagnosis } from "./helpers/claude-mock";

const TABLES = ["draft_level", "draft_mark_point", "mark_loss", "mark_reading", "attempt_statement", "question_attempt", "question", "paper", "mastery", "capture", "error_category", "exam_paper", "spec_statement"];
const PDF = new TextEncoder().encode("%PDF-1.7 fake");

async function api(path: string, init?: RequestInit) {
  return SELF.fetch(`https://app.test${path}`, init);
}
async function getJson(path: string): Promise<any> {
  const r = await api(path);
  expect(r.status).toBe(200);
  return r.json();
}
const postJson = (path: string, body: unknown) =>
  api(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

async function uploadFixtureScript(): Promise<number> {
  const minted = await (await postJson("/api/log/upload-url", { subject: "4bi1" })).json<{ url: string }>();
  const u = new URL(minted.url);
  const put = await api(u.pathname + u.search, { method: "PUT", headers: { "content-length": String(PDF.byteLength) }, body: PDF });
  expect(put.status).toBe(201);
  return (await put.json<{ captureId: number }>()).captureId;
}

beforeEach(async () => {
  for (const t of TABLES) await env.DB.prepare(`DELETE FROM ${t}`).run();
});
afterEach(() => vi.unstubAllGlobals());

async function bioCodes(n: number): Promise<string[]> {
  const { results } = await env.DB.prepare("SELECT code FROM spec_statement WHERE subject = '4BI1' ORDER BY id LIMIT ?").bind(n).all<{ code: string }>();
  return results.map((r) => r.code);
}

describe("end to end", () => {
  it("walks upload to confirmation to coverage change", async () => {
    // Empty database: the first request must seed the spine and the papers itself.
    const before = await getJson("/api/coverage");
    expect(before["4BI1"].statements).toBeGreaterThan(100);
    expect(before["J277"].statements).toBeGreaterThan(50);

    const [a, b, c] = await bioCodes(3);
    const captureId = await uploadFixtureScript();
    mockDiagnosis([
      { number: "1a", marksAvailable: 2, marksAwarded: 2, statementCodes: [a] },
      { number: "1b", marksAvailable: 3, marksAwarded: 1, statementCodes: [b], losses: [{ statementCode: b, errorCategory: "missing_unit" }] },
      { number: "2", marksAvailable: 2, marksAwarded: 2, statementCodes: [c] },
    ]);
    const proc = await postJson(`/api/captures/${captureId}/process`, { paperCode: "4BI1/1B", series: "2024-06", markSchemeText: "ms" });
    expect(proc.status).toBe(200);
    const result = await proc.json<any>();
    expect(result.pendingIds).toHaveLength(3);
    // 7 of 110 marks drafted: a question was missed, and she must be told.
    expect(result.totalMarksMismatch).toEqual({ expected: 110, actual: 7 });

    // Drafts affect nothing.
    expect((await getJson("/api/coverage"))["4BI1"].unseen).toBe(before["4BI1"].unseen);

    // She ticks the marks she actually wrote; the UI turns ticks into the confirm payload.
    const pending = await getJson("/api/pending");
    expect(pending).toHaveLength(3);
    for (const d of pending) {
      const ticks = Array.from({ length: d.marksAvailable }, () => true);
      const r = await postJson(`/api/pending/${d.id}/confirm`, { edits: buildConfirmEdits(d, ticks) });
      expect(r.status).toBe(200);
    }
    expect(await getJson("/api/pending")).toEqual([]);
    const after = await getJson("/api/coverage");
    expect(after["4BI1"].unseen).toBeLessThan(before["4BI1"].unseen);
    expect(after["4BI1"].unseen).toBe(before["4BI1"].unseen - 3);
    // Ticking all three marks on 1b restored statement b: it counts as correct, not just attempted.
    expect(after["4BI1"].correct + after["4BI1"].retained).toBe(3);
  });

  it("a rejected draft leaves no trace in coverage and leaves the queue", async () => {
    await getJson("/api/coverage");
    const [a] = await bioCodes(1);
    const captureId = await uploadFixtureScript();
    mockDiagnosis([{ number: "1", statementCodes: [a] }]);
    await postJson(`/api/captures/${captureId}/process`, { paperCode: "4BI1/1B", series: "2024-06", markSchemeText: "ms" });
    const before = await getJson("/api/coverage");
    const [d] = await getJson("/api/pending");
    const rej = await postJson(`/api/pending/${d.id}/reject`, {});
    expect(rej.status).toBe(200);
    expect(await getJson("/api/pending")).toEqual([]);
    expect(await getJson("/api/coverage")).toEqual(before);
  });
});

// ---- CRITICAL 1 (final review): the Today screen must be able to record its own actions ----
// Mirrors the upload -> confirm -> coverage walk above, for the three actions that are not an
// upload. Before the fix a Today card was text with no control, so `unseen` could only move by
// uploading a past paper with its mark scheme - 642 times - and the queue never rotated.
describe("end to end: Today -> record -> coverage", () => {
  it("recording a self-test from a Today card moves the statement out of unseen", async () => {
    const before = await getJson("/api/coverage");
    const today = await getJson("/api/today?minutes=60");
    expect(today.items.length).toBeGreaterThan(0);

    const item = today.items[0];
    // The card's own control carries everything the POST needs: no paper, no typed score.
    const html = todayItemHtml(item);
    expect(html).toMatch(/Tested myself — got it right/);
    const right = /<button[^>]*class="record-right"[^>]*>/.exec(html)![0];
    const attr = (n: string) => new RegExp(`data-${n}="([^"]*)"`).exec(right)![1];
    expect(Number(attr("statement"))).toBe(item.statementId);

    const r = await postJson("/api/attempts", {
      statementId: Number(attr("statement")),
      correct: attr("correct") === "1",
      conditions: attr("conditions"),
    });
    expect(r.status).toBe(201);

    const after = await getJson("/api/coverage");
    expect(after[item.subject].unseen).toBe(before[item.subject].unseen - 1);
    expect(after[item.subject].started).toBe(before[item.subject].started + 1);
  });

  it("a wrong self-test is evidence too: attempted, not unseen, and no invented error cluster", async () => {
    const today = await getJson("/api/today?minutes=60");
    const item = today.items.find((i: any) => i.action === "learn")!;
    const r = await postJson("/api/attempts", { statementId: item.statementId, correct: false, conditions: "closed_untimed" });
    expect(r.status).toBe(201);
    const cov = await getJson("/api/coverage");
    expect(cov[item.subject].attempted).toBeGreaterThanOrEqual(1);
    const next = await getJson("/api/today?minutes=60");
    const again = next.items.find((i: any) => i.statementId === item.statementId);
    if (again) expect(again.action).not.toBe("drill"); // no mark scheme, so no error category to invent
  });

  it("the queue she is served actually changes after she works through it", async () => {
    const first = (await getJson("/api/today?minutes=60")).items;
    for (const i of first) {
      const r = await postJson("/api/attempts", { statementId: i.statementId, correct: true, conditions: "closed_untimed" });
      expect(r.status).toBe(201);
    }
    const second = (await getJson("/api/today?minutes=60")).items;
    expect(second.map((i: any) => i.statementId)).not.toEqual(first.map((i: any) => i.statementId));
  });

  it("self-tests never reach the teacher-mark list, where they would push real answers off the page", async () => {
    const item = (await getJson("/api/today?minutes=60")).items[0];
    await postJson("/api/attempts", { statementId: item.statementId, correct: true, conditions: "closed_untimed" });
    expect(await getJson("/api/answers")).toEqual([]);
  });

  it("refuses a self-test it cannot attribute, and never invents a statement", async () => {
    expect((await postJson("/api/attempts", { statementId: 999999, correct: true })).status).toBe(400);
    expect((await postJson("/api/attempts", { statementId: 1, correct: "yes" })).status).toBe(400);
    const item = (await getJson("/api/today?minutes=60")).items[0];
    expect((await postJson("/api/attempts", { statementId: item.statementId, correct: true, conditions: "open" })).status).toBe(400);
  });
});

// A Drill card is the one Today action whose attempt moves no mastery state by design, so it is
// also the one that could still have left the queue frozen. It must change too.
describe("end to end: a drill she records stops being served", () => {
  it("recording the drill clears the cluster the card was built on", async () => {
    await getJson("/api/coverage");
    const [a] = await bioCodes(1);
    const captureId = await uploadFixtureScript();
    mockDiagnosis([
      { number: "1", marksAvailable: 3, marksAwarded: 0, statementCodes: [a],
        markPoints: Array.from({ length: 3 }, (_, i) => ({ text: `point ${i + 1}`, statementCode: a, errorCategory: "sig_figs" })),
        losses: [
          { statementCode: a, errorCategory: "sig_figs" },
          { statementCode: a, errorCategory: "sig_figs" },
          { statementCode: a, errorCategory: "sig_figs" },
        ] },
    ]);
    await postJson(`/api/captures/${captureId}/process`, { paperCode: "4BI1/1B", series: "2024-06", markSchemeText: "ms" });
    const [d] = await getJson("/api/pending");
    // She ticks nothing: all three marks lost, the same way three times.
    await postJson(`/api/pending/${d.id}/confirm`, { edits: buildConfirmEdits(d, [false, false, false]) });

    const statementId = d.statements[0].statementId;
    const itemFor = async () => (await getJson("/api/today?minutes=600")).items.find((i: any) => i.statementId === statementId);
    const drill = await itemFor();
    expect(drill.action).toBe("drill");
    expect(drill.reason).toMatch(/sig figs, 3 in the last \d+ days/);

    const html = todayItemHtml(drill);
    expect(html).toMatch(/data-conditions="timed"/);
    const r = await postJson("/api/attempts", { statementId, correct: true, conditions: "timed" });
    expect(r.status).toBe(201);
    expect((await itemFor())?.action).not.toBe("drill");
  });
});
