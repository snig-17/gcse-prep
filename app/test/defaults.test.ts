// LOAD-BEARING DEFAULTS.
//
// Every value here changes what the tool CLAIMS about her knowledge, or what it asks of her, and
// every one of them was unprotected: the final review changed `?? "closed_untimed"` in
// routes/capture.ts to `?? "closed_timed"` and all 403 tests still passed. With that flip every
// uploaded question becomes eligible to certify `retained`, so two ordinary untimed uploads a week
// apart would certify untimed work as exam-proven - the exact false "she knows this" the mastery
// rules exist to prevent.
//
// A default is not a style choice here. If one of these assertions fails, the number was changed,
// and the question is whether the DESIGN changed with it - not whether to update the assertion.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi, afterEach } from "vitest";
import indexHtml from "../public/index.html?raw";
import { GRACE_FRACTION } from "../public/logic.js";
import { DEFAULT_RETAIN_GAP_DAYS } from "../src/domain/mastery";
import { ERROR_WINDOW_DAYS } from "../src/domain/scheduler";
import { DEFAULT_CAPACITY_MINUTES, PLAN_END_BUFFER_DAYS } from "../src/db/readmodel";
import { processCapture } from "../src/routes/capture";
import { seedExamPapers, seedStatements } from "../seed/seed";
import { mockDiagnosis } from "./helpers/claude-mock";

const db = env.DB;
const TABLES = ["draft_level", "draft_mark_point", "mark_loss", "mark_reading", "attempt_statement", "question_attempt", "question", "paper", "mastery", "capture", "error_category", "exam_paper", "spec_statement"];

describe("conditions: an upload is UNTIMED unless she says otherwise", () => {
  beforeEach(async () => {
    for (const t of TABLES) await db.prepare(`DELETE FROM ${t}`).run();
    await seedStatements(db, [
      { subject: "J277", code: "1.1.1", text: "Cache", topicPath: "1.1 Architecture", assessedOnPaper1: true },
    ] as any);
    await seedExamPapers(db);
  });
  afterEach(() => vi.unstubAllGlobals());

  const captured = async (request: Record<string, unknown>) => {
    const key = `cs/${crypto.randomUUID()}.pdf`;
    await env.SCRIPTS.put(key, new TextEncoder().encode("%PDF-1.7 fake"));
    const ins = await db.prepare("INSERT INTO capture (r2_key, subject, uploaded_at, status) VALUES (?, 'cs', '2027-01-15T09:00:00.000Z', 'pending')").bind(key).run();
    mockDiagnosis([{ number: "1", marksAvailable: 2, marksAwarded: 2, statementCodes: ["1.1.1"] }]);
    await processCapture({ DB: db, SCRIPTS: env.SCRIPTS, ANTHROPIC_API_KEY: "test-key" } as any, ins.meta.last_row_id, request as any);
    return (await db.prepare("SELECT conditions FROM question_attempt ORDER BY id DESC LIMIT 1").first<{ conditions: string }>())!.conditions;
  };

  it("processCapture defaults to closed_untimed", async () => {
    expect(await captured({ paperCode: "J277/01", series: "2024-06", markSchemeText: "ms" })).toBe("closed_untimed");
  });

  it("and still honours what she chooses", async () => {
    expect(await captured({ paperCode: "J277/01", series: "2024-06", markSchemeText: "ms", conditions: "closed_timed" })).toBe("closed_timed");
  });

  it("the Log form's own default option is the same, so the UI and the server cannot disagree", () => {
    const select = /<select id="conditions">[\s\S]*?<\/select>/.exec(indexHtml)![0];
    const selected = [...select.matchAll(/<option value="([^"]+)"[^>]*\bselected\b/g)].map((m) => m[1]);
    expect(selected).toEqual(["closed_untimed"]);
    // and the first option, which is what a browser picks if `selected` is ever dropped
    expect(/<option value="([^"]+)"/.exec(select)![1]).toBe("closed_untimed");
  });
});

describe("the other load-bearing defaults", () => {
  it("DEFAULT_RETAIN_GAP_DAYS is 7: two timed correct attempts closer than a week are not retention", () => {
    expect(DEFAULT_RETAIN_GAP_DAYS).toBe(7);
  });

  it("PLAN_END_BUFFER_DAYS is 14: the first pass ends a fortnight before her earliest paper", () => {
    expect(PLAN_END_BUFFER_DAYS).toBe(14);
  });

  it("GRACE_FRACTION is 0.05: a day-one shortfall reads as 'just starting', not a red 'behind'", () => {
    expect(GRACE_FRACTION).toBe(0.05);
  });

  it("ERROR_WINDOW_DAYS is 21, and the drill reason quotes it rather than saying 'recent'", async () => {
    expect(ERROR_WINDOW_DAYS).toBe(21);
    const { buildQueue } = await import("../src/domain/scheduler");
    const [item] = buildQueue(
      [{ statementId: 1, state: "attempted", lastCorrectAt: null, lastTimedCorrectAt: null, recentErrors: ["sig_figs", "sig_figs", "sig_figs"], papers: [] }],
      120,
      new Date("2027-03-01T12:00:00.000Z"),
    );
    expect(item.reason).toContain(`in the last ${ERROR_WINDOW_DAYS} days`);
  });

  it("DEFAULT_CAPACITY_MINUTES is 60, matching the Log screen's selected option", () => {
    expect(DEFAULT_CAPACITY_MINUTES).toBe(60);
    const select = /<select id="minutes">[\s\S]*?<\/select>/.exec(indexHtml)![0];
    expect([...select.matchAll(/<option value="([^"]+)"[^>]*\bselected\b/g)].map((m) => m[1])).toEqual([String(DEFAULT_CAPACITY_MINUTES)]);
  });
});
