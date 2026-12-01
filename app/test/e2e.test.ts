// End to end through the real Worker: upload -> mark -> confirmation -> coverage.
// Nothing is seeded by the test: production seeding must populate an empty database itself.
import { SELF, env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildConfirmEdits } from "../public/logic.js";
import { mockDiagnosis } from "./helpers/claude-mock";

const TABLES = ["draft_mark_point", "mark_loss", "mark_reading", "attempt_statement", "question_attempt", "question", "paper", "mastery", "capture", "error_category", "exam_paper", "spec_statement"];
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
