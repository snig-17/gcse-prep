import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { confirmAttempt, recomputeMastery, recordAttempt, type AttemptInput, type QuestionType } from "../src/db/attempts";
import { getMastery } from "../src/db/mastery";
import { calibrationBias, disagreements, escalationList, readingStatement, recordReading, ReadingError } from "../src/domain/calibration";
import app from "../src/index";
import { pinClock } from "./helpers/clock";

const db = env.DB;
const longAgo = new Date("2020-01-01T00:00:00Z");
const now = new Date("2027-03-15T12:00:00Z");
// Her timeline, not today's date: these fixtures are dated in spring 2027 and an attempt may
// not be future-dated (helpers/clock.ts says why).
pinClock("2027-03-20T12:00:00.000Z");

const D = (day: number) => `2027-03-${String(day).padStart(2, "0")}T09:30:00.000Z`;

beforeEach(async () => {
  for (const t of ["mark_loss", "mark_reading", "attempt_statement", "exam_paper", "question_attempt", "question", "paper", "mastery", "error_category", "spec_statement"]) {
    await db.prepare(`DELETE FROM ${t}`).run();
  }
  await db.batch([
    db.prepare("INSERT INTO spec_statement (id, subject, code, text, topic_path) VALUES (1,'maths','1.1','a','t'),(2,'maths','1.2','b','t')"),
    db.prepare("INSERT INTO paper (id, subject, series, paper_code) VALUES (1,'maths','2027-03','P1')"),
  ]);
});

let qn = 0;
const attempt = (o: Partial<AttemptInput> = {}): AttemptInput => ({
  paperId: 1, questionNumber: `q${++qn}`, at: D(10), conditions: "closed_timed", marksAvailable: 16, marksAwarded: 0,
  questionType: "extended_levels", origin: "manual", ...o,
});

type Opts = { type?: QuestionType; avail?: number; at?: string; origin?: "manual" | "ai_pending" };
/** One attempt per [self, other] pair with both readings recorded. Available marks default to the self mark. */
async function pairReadings(pairs: [number, number][], source: "teacher" | "ai" = "teacher", o: Opts = {}): Promise<number[]> {
  const ids: number[] = [];
  for (const [self, other] of pairs) {
    const id = await recordAttempt(db, attempt({
      marksAvailable: o.avail ?? Math.max(self, other), marksAwarded: Math.min(self, o.avail ?? self),
      questionType: o.type ?? "extended_levels", at: o.at ?? D(10), origin: "manual",
    }));
    await recordReading(db, id, "self", self);
    await recordReading(db, id, source, other);
    // recordReading refuses drafts, so a pending attempt with stray readings (as left by older data) is forced directly.
    if (o.origin === "ai_pending") await db.prepare("UPDATE question_attempt SET origin = 'ai_pending' WHERE id = ?").bind(id).run();
    ids.push(id);
  }
  return ids;
}
const get = async (path: string) => (await app.fetch(new Request(`http://x${path}`), env as any, { waitUntil() {}, passThroughOnException() {} } as any));

describe("calibrationBias", () => {
  it("reports mean generosity across paired self and teacher readings", async () => {
    await pairReadings([[12, 10], [8, 7], [16, 14]]);
    const b = await calibrationBias(db, longAgo);
    expect(b!.meanGapPercent).toBeCloseTo(13.889, 2);
    expect(b!.sampleSize).toBe(3);
  });

  it("returns null rather than a fake number when there are no paired readings", async () => {
    expect(await calibrationBias(db, longAgo)).toBeNull();
  });

  it("returns null when there are too few paired readings (2 is not a measurement)", async () => {
    await pairReadings([[12, 10], [8, 7]]);
    expect(await calibrationBias(db, longAgo)).toBeNull();
  });

  it("normalises by marks available, not raw marks", async () => {
    // Each pair: self 6, teacher 4 on a 10-marker = +20 points.
    await pairReadings([[6, 4], [6, 4], [6, 4]], "teacher", { avail: 10 });
    expect((await calibrationBias(db, longAgo))!.meanGapPercent).toBeCloseTo(20, 5);
  });

  it("is a mean of per-attempt ratios, not a pooled ratio", async () => {
    // [self, teacher, available]: 20%, 50%, 0% -> mean 23.33. Pooled (4 / 34) would be 11.76.
    for (const [self, teacher, avail] of [[6, 4, 10], [3, 1, 4], [2, 2, 20]]) {
      const id = await recordAttempt(db, attempt({ marksAvailable: avail, marksAwarded: self }));
      await recordReading(db, id, "teacher", teacher);
    }
    expect((await calibrationBias(db, longAgo))!.meanGapPercent).toBeCloseTo(23.333, 2);
  });

  it("is negative when she under-marks herself", async () => {
    await pairReadings([[4, 6], [4, 6], [4, 6]], "teacher", { avail: 10 });
    expect((await calibrationBias(db, longAgo))!.meanGapPercent).toBeCloseTo(-20, 5);
  });

  it("ignores AI readings and unpaired self readings", async () => {
    await pairReadings([[6, 0], [6, 0], [6, 0]], "ai", { avail: 10 });
    expect(await calibrationBias(db, longAgo)).toBeNull();
  });

  it("only counts attempts since the cutoff", async () => {
    await pairReadings([[6, 4], [6, 4], [6, 4]], "teacher", { avail: 10, at: D(1) });
    expect(await calibrationBias(db, new Date(D(5)))).toBeNull();
    expect((await calibrationBias(db, new Date(D(1))))!.sampleSize).toBe(3);
  });

  it("never reads pending drafts", async () => {
    await pairReadings([[6, 4], [6, 4], [6, 4]], "teacher", { avail: 10, origin: "ai_pending" });
    expect(await calibrationBias(db, longAgo)).toBeNull();
  });
});

describe("disagreements", () => {
  it("flags a disagreement only above the threshold", async () => {
    await pairReadings([[12, 8]], "ai");
    expect(await disagreements(db, 3)).toHaveLength(1);
    expect(await disagreements(db, 5)).toHaveLength(0);
  });

  it("'above' is strict: a gap equal to the threshold is not flagged", async () => {
    await pairReadings([[12, 8]], "ai");
    expect(await disagreements(db, 4)).toHaveLength(0);
  });

  it("flags both directions and says which", async () => {
    await pairReadings([[12, 8], [3, 9]], "teacher");
    const d = await disagreements(db, 2);
    expect(d.map((x) => [x.gap, x.direction])).toEqual([[6, "harsh"], [4, "generous"]]);
  });

  it("never reads pending drafts", async () => {
    await pairReadings([[12, 0]], "ai", { origin: "ai_pending" });
    expect(await disagreements(db, 0)).toEqual([]);
  });
});

describe("escalationList", () => {
  const seed = async (rows: { type: QuestionType; gap: number; avail?: number; at?: string }[]) => {
    for (const r of rows) await pairReadings([[10, 10 - r.gap]], "ai", { type: r.type, avail: r.avail ?? 16, at: r.at ?? D(10) });
  };

  it("escalates only levels-marked answers, highest stakes first", async () => {
    await seed([{ type: "short", gap: 9, avail: 12 }, { type: "extended_levels", gap: 4 }, { type: "extended_levels", gap: 7 }]);
    const e = await escalationList(db, now, 3);
    expect(e.every((x) => x.questionType === "extended_levels")).toBe(true);
    expect(e).toHaveLength(2);
    expect(e[0].gap).toBe(7);
  });

  it("never includes calculation or short answers however large the gap", async () => {
    await seed([{ type: "calculation", gap: 9, avail: 12 }, { type: "short", gap: 9, avail: 12 }]);
    expect(await escalationList(db, now, 10)).toEqual([]);
  });

  it("caps the fortnightly escalation list so it stays actionable", async () => {
    await seed(Array.from({ length: 40 }, (_, i) => ({ type: "extended_levels" as const, gap: 2 + (i % 8) })));
    expect(await escalationList(db, now, 3)).toHaveLength(3);
    expect((await escalationList(db, now, 3)).map((x) => x.gap)).toEqual([9, 9, 9]);
  });

  it("a zero or negative limit returns nothing", async () => {
    await seed([{ type: "extended_levels", gap: 5 }]);
    expect(await escalationList(db, now, 0)).toEqual([]);
    expect(await escalationList(db, now, -1)).toEqual([]);
  });

  // Superseded by design 7.2a (final whole-branch review): a model marking against level
  // descriptors is not reliable enough for its AGREEMENT to clear an answer either, so every
  // levels answer is eligible. The gap still orders the list, so the contested ones come first.
  it("keeps a small-gap levels answer eligible, but behind every bigger disagreement", async () => {
    await seed([{ type: "extended_levels", gap: 1 }, { type: "extended_levels", gap: 0 }]);
    expect((await escalationList(db, now, 3)).map((x) => x.gap)).toEqual([1, 0]);
    await seed([{ type: "extended_levels", gap: 6 }]);
    expect((await escalationList(db, now, 2)).map((x) => x.gap)).toEqual([6, 1]);
  });

  it("only looks at the last fortnight", async () => {
    await seed([{ type: "extended_levels", gap: 6, at: D(1) }, { type: "extended_levels", gap: 3, at: D(10) }]);
    const e = await escalationList(db, now, 3);
    expect(e.map((x) => x.gap)).toEqual([3]);
  });

  it("lists an attempt once even with both an AI and a teacher reading", async () => {
    const [id] = await pairReadings([[10, 6]], "ai");
    await recordReading(db, id, "ai", 6);
    const e = await escalationList(db, now, 5);
    expect(e).toHaveLength(1);
    expect(e[0].gap).toBe(4);
  });

  it("ties on gap go to the bigger question", async () => {
    await seed([{ type: "extended_levels", gap: 4, avail: 12 }, { type: "extended_levels", gap: 4, avail: 16 }]);
    expect((await escalationList(db, now, 3)).map((x) => x.marksAvailable)).toEqual([16, 12]);
  });

  it("drops attempts the teacher has already marked, so the list keeps producing NEW teacher readings", async () => {
    const [marked] = await pairReadings([[10, 4]], "teacher");
    const [fresh] = await pairReadings([[10, 6]], "ai");
    await recordReading(db, marked, "ai", 2);
    expect((await escalationList(db, now, 3)).map((x) => x.attemptId)).toEqual([fresh]);
  });

  it("never includes pending drafts", async () => {
    await pairReadings([[10, 0]], "ai", { origin: "ai_pending" });
    expect(await escalationList(db, now, 3)).toEqual([]);
  });
});

describe("self drives mastery; ai and teacher do not", () => {
  const snapshot = async () => ({
    mastery: await getMastery(db, 1),
    stmts: (await db.prepare("SELECT question_attempt_id, statement_id, correct, applied FROM attempt_statement ORDER BY 1,2").all()).results,
    attempts: (await db.prepare("SELECT id, marks_awarded, origin FROM question_attempt ORDER BY id").all()).results,
  });

  it("mastery follows the self reading, not the AI or teacher one", async () => {
    const id = await recordAttempt(db, attempt({ marksAvailable: 2, marksAwarded: 2, questionType: "short", statements: [{ statementId: 1, correct: true }] }));
    await recordReading(db, id, "ai", 0);
    await recordReading(db, id, "teacher", 0);
    await recomputeMastery(db, [1]);
    expect((await getMastery(db, 1)).state).toBe("correct");
  });

  it("recording AI and teacher readings changes nothing about mastery or the attempt", async () => {
    const id = await recordAttempt(db, attempt({ marksAvailable: 2, marksAwarded: 2, questionType: "short", statements: [{ statementId: 1, correct: true }] }));
    const before = await snapshot();
    await recordReading(db, id, "ai", 0);
    await recordReading(db, id, "teacher", 0);
    await recomputeMastery(db, [1]);
    expect(await snapshot()).toEqual(before);
  });

  it("on confirmation the self reading is HER (edited) mark and the ai reading is the model's draft", async () => {
    const id = await recordAttempt(db, attempt({ marksAvailable: 4, marksAwarded: 1, questionType: "short", origin: "ai_pending", statements: [{ statementId: 2, correct: false }] }));
    await confirmAttempt(db, id, { marksAwarded: 3 });
    const rs = (await db.prepare("SELECT source, marks FROM mark_reading WHERE question_attempt_id = ? ORDER BY source").bind(id).all()).results;
    expect(rs).toEqual([{ source: "ai", marks: 1 }, { source: "self", marks: 3 }]);
  });

  it("a manual attempt writes a self reading equal to her mark, and no ai or teacher reading", async () => {
    const id = await recordAttempt(db, attempt({ marksAvailable: 4, marksAwarded: 3, questionType: "short" }));
    const rs = (await db.prepare("SELECT source, marks FROM mark_reading WHERE question_attempt_id = ?").bind(id).all()).results;
    expect(rs).toEqual([{ source: "self", marks: 3 }]);
  });

  it("a pending draft writes no readings until confirmed", async () => {
    await recordAttempt(db, attempt({ marksAvailable: 4, marksAwarded: 1, questionType: "short", origin: "ai_pending" }));
    expect((await db.prepare("SELECT COUNT(*) AS n FROM mark_reading").first<{ n: number }>())!.n).toBe(0);
  });
});

describe("recordReading", () => {
  it("replaces rather than duplicates a reading from the same source", async () => {
    const id = await recordAttempt(db, attempt({ marksAvailable: 4, marksAwarded: 3, questionType: "short" }));
    await recordReading(db, id, "teacher", 1);
    await recordReading(db, id, "teacher", 2);
    const rs = (await db.prepare("SELECT marks FROM mark_reading WHERE question_attempt_id = ? AND source = 'teacher'").bind(id).all()).results;
    expect(rs).toEqual([{ marks: 2 }]);
  });

  it("rejects readings for unconfirmed drafts, and the route returns 400", async () => {
    const id = await recordAttempt(db, attempt({ marksAvailable: 4, marksAwarded: 1, questionType: "short", origin: "ai_pending" }));
    await expect(recordReading(db, id, "teacher", 2)).rejects.toThrow(ReadingError);
    const r = await app.fetch(new Request(`http://x/api/attempts/${id}/teacher-reading`, { method: "POST", body: JSON.stringify({ marks: 2 }) }), env as any, { waitUntil() {}, passThroughOnException() {} } as any);
    expect(r.status).toBe(400);
    expect((await db.prepare("SELECT COUNT(*) AS n FROM mark_reading").first<{ n: number }>())!.n).toBe(0);
  });

  it("rejects out-of-range marks, unknown attempts and bad sources", async () => {
    const id = await recordAttempt(db, attempt({ marksAvailable: 4, marksAwarded: 3, questionType: "short" }));
    await expect(recordReading(db, id, "teacher", 5)).rejects.toThrow(ReadingError);
    await expect(recordReading(db, id, "teacher", -1)).rejects.toThrow(ReadingError);
    await expect(recordReading(db, id, "teacher", 1.5)).rejects.toThrow(ReadingError);
    await expect(recordReading(db, 9999, "teacher", 1)).rejects.toThrow(ReadingError);
    await expect(recordReading(db, id, "parent" as any, 1)).rejects.toThrow(ReadingError);
  });
});

describe("confirm's reading writes are guarded by pending", () => {
  it("a reading write that lost the confirm race changes nothing", async () => {
    const id = await recordAttempt(db, attempt({ marksAvailable: 4, marksAwarded: 1, questionType: "short", origin: "ai_pending" }));
    await confirmAttempt(db, id, { marksAwarded: 3 });
    // Request B, loaded while pending, runs its guarded writes after A confirmed.
    await readingStatement(db, id, "self", 0, true).run();
    await readingStatement(db, id, "ai", 4, true).run();
    const rs = (await db.prepare("SELECT source, marks FROM mark_reading WHERE question_attempt_id = ? ORDER BY source").bind(id).all()).results;
    expect(rs).toEqual([{ source: "ai", marks: 1 }, { source: "self", marks: 3 }]);
  });
});

describe("concurrent confirmation", () => {
  it("the loser of a confirm race leaves the self reading equal to the attempt's own marks", async () => {
    const id = await recordAttempt(db, attempt({ marksAvailable: 4, marksAwarded: 1, questionType: "short", origin: "ai_pending" }));
    const outcomes = await Promise.allSettled([confirmAttempt(db, id, { marksAwarded: 3 }), confirmAttempt(db, id, { marksAwarded: 2 })]);
    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    const a = await db.prepare("SELECT marks_awarded AS m FROM question_attempt WHERE id = ?").bind(id).first<{ m: number }>();
    const self = await db.prepare("SELECT marks FROM mark_reading WHERE question_attempt_id = ? AND source = 'self'").bind(id).first<{ marks: number }>();
    expect(self!.marks).toBe(a!.m);
    const ai = await db.prepare("SELECT marks FROM mark_reading WHERE question_attempt_id = ? AND source = 'ai'").bind(id).first<{ marks: number }>();
    expect(ai!.marks).toBe(1);
  });
});

describe("routes", () => {
  it("GET /api/calibration is null, not zero, with no data", async () => {
    expect(await (await get("/api/calibration")).json()).toEqual({ bias: null });
  });

  it("GET /api/escalations caps at 5 even if asked for more", async () => {
    const recent = new Date(Date.now() - 86_400_000).toISOString();
    for (let i = 0; i < 12; i++) await pairReadings([[10, 4]], "ai", { at: recent });
    const body: any = await (await get("/api/escalations?limit=100")).json();
    expect(body.escalations).toHaveLength(5);
    expect(((await (await get("/api/escalations")).json()) as any).escalations).toHaveLength(3);
  });

  it("POST teacher-reading accepts only teacher marks and validates range", async () => {
    const id = await recordAttempt(db, attempt({ marksAvailable: 4, marksAwarded: 3, questionType: "short" }));
    const post = (marks: unknown) =>
      app.fetch(new Request(`http://x/api/attempts/${id}/teacher-reading`, { method: "POST", body: JSON.stringify({ marks }) }), env as any, { waitUntil() {}, passThroughOnException() {} } as any);
    expect((await post(2)).status).toBe(201);
    expect((await post(9)).status).toBe(400);
    expect((await db.prepare("SELECT source FROM mark_reading WHERE marks = 2 AND source <> 'self'").all()).results).toEqual([{ source: "teacher" }]);
  });
});

// ---- IMPORTANT 2 (final review): an escalated answer must be reachable for the teacher's mark ----
// /api/escalations reaches back 14 days with no limit; /api/answers was LIMIT 30 by recency and is
// the ONLY place a teacher mark can be entered. One real paper is 20-40 questions, so the answer
// layer 4 flagged fell off the page after the next paper, and layer 3's sample of 3 was unreachable.
describe("every escalated answer is reachable on /api/answers", () => {
  it("stays on the page even behind a whole paper of newer answers", async () => {
    const old = new Date(Date.now() - 10 * 86_400_000).toISOString();
    const fresh = new Date(Date.now() - 1 * 86_400_000).toISOString();
    // The flagged levels answer, ten days old.
    await pairReadings([[14, 8]], "ai", { at: old, avail: 16 });
    // Then a whole paper of newer answers: 40 questions, far more than the recency page holds.
    for (let i = 0; i < 40; i++) await pairReadings([[4, 4]], "ai", { at: fresh, type: "short", avail: 4 });

    const escalations = ((await (await get("/api/escalations")).json()) as any).escalations;
    expect(escalations.length).toBeGreaterThan(0);
    const answers = (await (await get("/api/answers")).json()) as any[];
    const ids = answers.map((a) => a.attemptId);
    for (const e of escalations) expect(ids).toContain(e.attemptId);
    // and they are first, where she will find them
    expect(ids.slice(0, escalations.length)).toEqual(escalations.map((e: any) => e.attemptId));
    expect(answers[0].escalated).toBe(true);
  });

  it("the recency page is still served when nothing is escalated", async () => {
    await pairReadings([[4, 4]], "ai", { at: new Date().toISOString(), type: "short", avail: 4 });
    const answers = (await (await get("/api/answers")).json()) as any[];
    expect(answers).toHaveLength(1);
    expect(answers[0].escalated).toBe(false);
  });
});
