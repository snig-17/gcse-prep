// End to end through the real Worker: upload -> mark -> confirmation -> coverage.
// Nothing is seeded by the test: production seeding must populate an empty database itself.
import { SELF, env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildConfirmEdits, buildLevelConfirmEdits, todayItemHtml } from "../public/logic.js";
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

// ---- CRITICAL (open finding 1): no self-test can certify exam-readiness ----
// A `paper` Today card used to write `closed_timed` from a button press, and `closed_timed` is the
// only condition that can reach `retained`. One press moved a statement to `correct`; a second
// press 7 days later reached `retained` - no script, no mark scheme, no clock. The invariant this
// tool's one claim rests on is that only a timed closed-book answer, twice, a gap apart, can
// certify retention, so the refusal lives at the boundary and not in the view.
describe("end to end: no sequence of self-tests can reach retained", () => {
  const stateOf = (statementId: number) =>
    env.DB.prepare("SELECT state, last_timed_correct_at AS anchor FROM mastery WHERE statement_id = ?")
      .bind(statementId)
      .first<{ state: string; anchor: string | null }>();

  it("refuses a closed_timed self-test outright, on the only shape that carries no paper", async () => {
    await getJson("/api/coverage");
    const item = (await getJson("/api/today?minutes=60")).items[0];
    const r = await postJson("/api/attempts", { statementId: item.statementId, correct: true, conditions: "closed_timed" });
    expect(r.status).toBe(400);
    expect((await r.json<any>()).error).toMatch(/cannot be closed_timed/);
    expect(await stateOf(item.statementId)).toBeNull(); // nothing was written at all
  });

  it("NO sequence of self-tests reaches retained, whatever conditions the client claims", async () => {
    await getJson("/api/coverage");
    const item = (await getJson("/api/today?minutes=60")).items[0];
    const id = item.statementId;
    // Every condition the vocabulary has, not merely the ones currently allowed: the property is
    // "a self-test cannot certify retention", so the test must not be parameterised by the list
    // under test. Refusals are expected and fine; what must never happen is `retained`.
    const conditions = ["closed_timed", "closed_untimed", "timed", "open"];
    // Spaced over four months, every pair far more than the 7-day retention gap apart. Two
    // closed_timed presses a gap apart is exactly the sequence that used to certify.
    const days = [120, 100, 80, 60, 40, 20, 10, 5, 3, 2, 1, 0];
    let accepted = 0;
    for (const [i, d] of days.entries()) {
      const at = new Date(Date.now() - d * 86_400_000).toISOString();
      const c = conditions[i % conditions.length];
      const r = await postJson("/api/attempts", { statementId: id, correct: true, conditions: c, at });
      expect([201, 400], `self-test ${i + 1} (${c})`).toContain(r.status);
      if (r.status === 201) accepted++;
      const row = await stateOf(id);
      if (!row) continue;
      expect(row.state, `after self-test ${i + 1} (${c})`).not.toBe("retained");
      expect(row.anchor, `a self-test must never set the timed anchor (${c})`).toBeNull();
    }
    expect(accepted, "the honest conditions must still be recordable").toBeGreaterThan(0);
    expect((await stateOf(id))!.state).toBe("correct");
    // And nothing in the read model claims retention for this subject either.
    expect((await getJson("/api/coverage"))[item.subject].retained).toBe(0);
  });

  // The same laundering through the OTHER shape: a FULL-attempt POST (paperId + questionNumber)
  // naming the synthetic self-test paper by id. `recordSelfTest` refuses `closed_timed`, but this
  // route went straight past it - posted twice, 9 days apart, it reached `retained` with no
  // upload, no mark scheme and no clock. Ruling R34e left it on a reachability claim that was
  // false: nothing creates a `paper` row but a capture or this synthetic one.
  it("refuses closed_timed against the synthetic self-test paper, however the attempt is shaped", async () => {
    await getJson("/api/coverage");
    const item = (await getJson("/api/today?minutes=60")).items[0];
    // One honest self-test, which is what brings the synthetic paper into existence.
    expect((await postJson("/api/attempts", { statementId: item.statementId, correct: true })).status).toBe(201);
    const paper = (await env.DB.prepare("SELECT id, paper_code AS code FROM paper WHERE series = 'self-test'").first<{ id: number; code: string }>())!;
    expect(paper.code).toMatch(/^SELF\//);

    // Two "timed" sittings 9 days apart - the sequence that certified retention.
    for (const d of [9, 0]) {
      const r = await postJson("/api/attempts", {
        paperId: paper.id, questionNumber: item.code, at: new Date(Date.now() - d * 86_400_000).toISOString(),
        conditions: "closed_timed", marksAvailable: 1, marksAwarded: 1, questionType: "short",
        statements: [{ statementId: item.statementId, correct: true }],
      });
      expect(r.status).toBe(400);
      expect((await r.json<any>()).error).toMatch(/cannot be closed_timed/);
    }
    const row = (await stateOf(item.statementId))!;
    expect(row.state).not.toBe("retained");
    expect(row.anchor).toBeNull();
    expect((await getJson("/api/coverage"))[item.subject].retained).toBe(0);
    // Nothing was written: the refusal lands before the question row is created.
    const n = await env.DB.prepare("SELECT COUNT(*) n FROM question_attempt WHERE conditions = 'closed_timed'").first<{ n: number }>();
    expect(n!.n).toBe(0);
  });

  it("an honest condition against that same paper is still recordable", async () => {
    // The guard is the self-test paper plus `closed_timed`, not the paper: the shape §7.3a uses
    // must keep working, or the Today screen's own record control stops recording.
    await getJson("/api/coverage");
    const item = (await getJson("/api/today?minutes=60")).items[0];
    expect((await postJson("/api/attempts", { statementId: item.statementId, correct: true, conditions: "timed" })).status).toBe(201);
    const paper = (await env.DB.prepare("SELECT id FROM paper WHERE series = 'self-test'").first<{ id: number }>())!;
    const r = await postJson("/api/attempts", {
      paperId: paper.id, questionNumber: item.code, at: new Date().toISOString(),
      conditions: "closed_untimed", marksAvailable: 1, marksAwarded: 1, questionType: "short",
      statements: [{ statementId: item.statementId, correct: true }],
    });
    expect(r.status).toBe(201);
  });

  it("a timed paper she actually sat and uploaded is still the route to retained", async () => {
    // The fix must not close the honest route: the same statement, twice under time, through the
    // upload path, reaches `retained`.
    await getJson("/api/coverage");
    const [a] = await bioCodes(1);
    // Two real sittings, 20 days apart and both in the past: the retention gap is 7 days.
    const sittings = [30, 10].map((d) => new Date(Date.now() - d * 86_400_000).toISOString());
    for (const satAt of sittings) {
      const captureId = await uploadFixtureScript();
      mockDiagnosis([{ number: "1", marksAvailable: 2, marksAwarded: 2, statementCodes: [a] }]);
      const proc = await postJson(`/api/captures/${captureId}/process`, {
        paperCode: "4BI1/1B", series: "2024-06", markSchemeText: "ms", conditions: "closed_timed", satAt,
      });
      expect(proc.status).toBe(200);
      const [d] = await getJson("/api/pending");
      const r = await postJson(`/api/pending/${d.id}/confirm`, { edits: buildConfirmEdits(d, [true, true]) });
      expect(r.status).toBe(200);
    }
    const statementId = (await env.DB.prepare("SELECT id FROM spec_statement WHERE code = ?").bind(a).first<{ id: number }>())!.id;
    expect((await stateOf(statementId))!.state).toBe("retained");
  });
});

// ---- IMPORTANT (open finding 2): a strong answer must not destroy evidence ----
// A sub-top band used to write `correct: false` for every statement the answer touched, which
// db/mastery.ts reads as a closed-book FAILURE: it demoted a `retained` statement to `attempted`,
// cleared lastTimedCorrectAt, and stamped lastFailureAt - which voids any correct answer at the
// same instant elsewhere in the same paper. Spec 7.4 licenses withholding credit, not asserting a
// failure the mark scheme cannot attribute. An 11-of-16 is not a failed attempt.
describe("end to end: a strong levels answer does not destroy evidence", () => {
  const stateOf = (statementId: number) =>
    env.DB.prepare("SELECT state, last_timed_correct_at AS anchor, last_failure_at AS failure FROM mastery WHERE statement_id = ?")
      .bind(statementId)
      .first<{ state: string; anchor: string | null; failure: string | null }>();
  const idOf = async (code: string) =>
    (await env.DB.prepare("SELECT id FROM spec_statement WHERE code = ?").bind(code).first<{ id: number }>())!.id;

  /** Two uploaded timed papers a gap apart: the only honest route to `retained`. */
  async function certifyRetained(code: string): Promise<void> {
    for (const d of [40, 20]) {
      const captureId = await uploadFixtureScript();
      mockDiagnosis([{ number: "1", marksAvailable: 2, marksAwarded: 2, statementCodes: [code] }]);
      const proc = await postJson(`/api/captures/${captureId}/process`, {
        paperCode: "4BI1/1B", series: "2024-06", markSchemeText: "ms",
        conditions: "closed_timed", satAt: new Date(Date.now() - d * 86_400_000).toISOString(),
      });
      expect(proc.status).toBe(200);
      const [draft] = await getJson("/api/pending");
      expect((await postJson(`/api/pending/${draft.id}/confirm`, { edits: buildConfirmEdits(draft, [true, true]) })).status).toBe(200);
    }
    expect((await stateOf(await idOf(code)))!.state).toBe("retained");
  }

  it("a Level 3 of 4 on a 16-marker leaves a retained statement retained", async () => {
    await getJson("/api/coverage");
    const [a] = await bioCodes(1);
    await certifyRetained(a);
    const before = (await stateOf(await idOf(a)))!;

    const captureId = await uploadFixtureScript();
    mockDiagnosis([
      {
        number: "6", marksAvailable: 16, marksAwarded: 9, questionType: "extended_levels", statementCodes: [a],
        levels: [
          { level: 1, marksFrom: 1, marksTo: 4, text: "L1" },
          { level: 2, marksFrom: 5, marksTo: 8, text: "L2" },
          { level: 3, marksFrom: 9, marksTo: 12, text: "L3" },
          { level: 4, marksFrom: 13, marksTo: 16, text: "L4" },
        ],
      },
    ]);
    await postJson(`/api/captures/${captureId}/process`, { paperCode: "4BI1/1B", series: "2024-06", markSchemeText: "ms" });
    const [d] = await getJson("/api/pending");
    const edits = buildLevelConfirmEdits(d, 2); // Level 3 of 4: 9-12 of 16, grade-9 territory
    expect(edits.statements).toEqual([]);
    expect((await postJson(`/api/pending/${d.id}/confirm`, { edits })).status).toBe(200);

    const after = (await stateOf(await idOf(a)))!;
    expect(after.state).toBe("retained");
    expect(after.anchor).toBe(before.anchor);
    expect(after.failure).toBe(before.failure);
    // The marks are still in the ledger, and the answer is still on the escalation list, which
    // is where 7.2a says a levels answer's real check lives.
    const marks = await env.DB.prepare("SELECT marks_awarded AS m FROM question_attempt WHERE id = ?").bind(d.id).first<{ m: number }>();
    expect(marks!.m).toBe(10);
    expect((await getJson("/api/escalations")).escalations.some((e: any) => e.attemptId === d.id)).toBe(true);
  });

  // The same harm again, through the shape no screen uses: `POST /api/pending/:id/confirm` with
  // NO edits, which used to apply the draft's own attribution verbatim. The view's abstention is
  // not enough; the rule has to hold at the boundary (db/attempts.ts confirmAttempt).
  it("confirming a sub-top-band levels draft with NO edits leaves a retained statement untouched", async () => {
    await getJson("/api/coverage");
    const [a] = await bioCodes(1);
    await certifyRetained(a);
    const before = (await stateOf(await idOf(a)))!;
    expect(before.anchor).not.toBeNull();

    const captureId = await uploadFixtureScript();
    mockDiagnosis([
      {
        number: "6", marksAvailable: 16, marksAwarded: 9, questionType: "extended_levels", statementCodes: [a], losses: [{ statementCode: a, errorCategory: "missing_unit" }],
        levels: [
          { level: 1, marksFrom: 1, marksTo: 4, text: "L1" },
          { level: 2, marksFrom: 5, marksTo: 8, text: "L2" },
          { level: 3, marksFrom: 9, marksTo: 12, text: "L3" },
          { level: 4, marksFrom: 13, marksTo: 16, text: "L4" },
        ],
      },
    ]);
    await postJson(`/api/captures/${captureId}/process`, { paperCode: "4BI1/1B", series: "2024-06", markSchemeText: "ms" });
    const [d] = await getJson("/api/pending");
    // The draft records which statement the answer touched, and the AI's unattributable
    // `correct: false` with it - the shape that used to be applied verbatim.
    expect(d.statements).toEqual([{ statementId: await idOf(a), correct: false }]);
    // ...and a LOSS on it, the second route to the same assertion: mergedStatements turns a loss
    // into correct:false. Pins the losses half of the abstention independently of the statements half.
    expect(d.losses).toEqual([{ statementId: await idOf(a), errorCategory: "missing_unit" }]);
    // No edits at all - not even an empty `edits` key.
    expect((await postJson(`/api/pending/${d.id}/confirm`, {})).status).toBe(200);

    const after = (await stateOf(await idOf(a)))!;
    expect(after.state).toBe("retained");
    expect(after.anchor).toBe(before.anchor);
    expect(after.failure).toBe(before.failure);
    // Nothing was asserted either way: no statement evidence was written for this attempt at all.
    const rows = await env.DB.prepare("SELECT COUNT(*) n FROM attempt_statement WHERE question_attempt_id = ?").bind(d.id).first<{ n: number }>();
    expect(rows!.n).toBe(0);
    const lossRows = await env.DB.prepare("SELECT COUNT(*) n FROM mark_loss WHERE question_attempt_id = ?").bind(d.id).first<{ n: number }>();
    expect(lossRows!.n).toBe(0);
  });

  // Relabelling the draft does not turn the model's attribution into a judgement. `levels` is
  // read from what the draft IS (cur.questionType), so a levels -> short edit cannot reopen the hole.
  it("relabelling a sub-top-band levels draft as short on confirm does not assert its failure", async () => {
    await getJson("/api/coverage");
    const [a] = await bioCodes(1);
    await certifyRetained(a);
    const before = (await stateOf(await idOf(a)))!;
    const captureId = await uploadFixtureScript();
    mockDiagnosis([
      {
        number: "6", marksAvailable: 16, marksAwarded: 9, questionType: "extended_levels", statementCodes: [a],
        losses: [{ statementCode: a, errorCategory: "missing_unit" }],
        levels: [
          { level: 1, marksFrom: 1, marksTo: 8, text: "L1" },
          { level: 2, marksFrom: 9, marksTo: 16, text: "L2" },
        ],
      },
    ]);
    await postJson(`/api/captures/${captureId}/process`, { paperCode: "4BI1/1B", series: "2024-06", markSchemeText: "ms" });
    const [d] = await getJson("/api/pending");
    expect((await postJson(`/api/pending/${d.id}/confirm`, { edits: { questionType: "short" } })).status).toBe(200);
    const after = (await stateOf(await idOf(a)))!;
    expect(after.state).toBe("retained");
    expect(after.anchor).toBe(before.anchor);
    expect(after.failure).toBe(before.failure);
  });

  // The other side of the same boundary: abstention must not swallow the credit the TOP band
  // earns. The AI's own mark is almost never the full 16, so if the draft kept no statement ids
  // this path would credit nothing and a top-band answer would advance no coverage at all.
  it("a top-band pick on the same draft still credits the statements it covers", async () => {
    await getJson("/api/coverage");
    const [a] = await bioCodes(1);
    const captureId = await uploadFixtureScript();
    mockDiagnosis([
      {
        number: "6", marksAvailable: 16, marksAwarded: 9, questionType: "extended_levels", statementCodes: [a],
        levels: [
          { level: 1, marksFrom: 1, marksTo: 8, text: "L1" },
          { level: 2, marksFrom: 9, marksTo: 16, text: "L2" },
        ],
      },
    ]);
    await postJson(`/api/captures/${captureId}/process`, { paperCode: "4BI1/1B", series: "2024-06", markSchemeText: "ms" });
    const [d] = await getJson("/api/pending");
    const edits = buildLevelConfirmEdits(d, 1); // the top band of two
    expect(edits.statements).toEqual([{ statementId: await idOf(a), correct: true }]);
    expect((await postJson(`/api/pending/${d.id}/confirm`, { edits })).status).toBe(200);
    expect((await stateOf(await idOf(a)))!.state).toBe("correct");
  });

  it("a sub-top band on one question does not void a correct answer elsewhere in the same paper", async () => {
    await getJson("/api/coverage");
    const [a, b] = await bioCodes(2);
    await certifyRetained(b);
    const before = (await stateOf(await idOf(b)))!;

    // One paper, one instant: a short question she got right on `a`, and a Level 2 of 3 16-marker
    // touching `b`. The levels answer must not reach back and void the short question's evidence.
    const captureId = await uploadFixtureScript();
    mockDiagnosis([
      { number: "1", marksAvailable: 2, marksAwarded: 2, statementCodes: [a] },
      { number: "6", marksAvailable: 16, marksAwarded: 9, questionType: "extended_levels", statementCodes: [a, b] },
    ]);
    await postJson(`/api/captures/${captureId}/process`, {
      paperCode: "4BI1/1B", series: "2024-06", markSchemeText: "ms", conditions: "closed_timed",
    });
    const pending = await getJson("/api/pending");
    const levels = pending.find((p: any) => p.questionType === "extended_levels");
    const short = pending.find((p: any) => p.questionType !== "extended_levels");
    expect((await postJson(`/api/pending/${levels.id}/confirm`, { edits: buildLevelConfirmEdits(levels, 1) })).status).toBe(200);
    expect((await postJson(`/api/pending/${short.id}/confirm`, { edits: buildConfirmEdits(short, [true, true]) })).status).toBe(200);

    expect((await stateOf(await idOf(a)))!.state).toBe("correct"); // credited, not voided
    expect((await stateOf(await idOf(a)))!.failure).toBeNull();
    expect((await stateOf(await idOf(b)))!.state).toBe("retained");
    expect((await stateOf(await idOf(b)))!.anchor).toBe(before.anchor);
  });
});
