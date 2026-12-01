import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { confirmAttempt, recordAttempt, type AttemptInput } from "../src/db/attempts";
import { getMastery, saveMastery } from "../src/db/mastery";
import { runScheduled } from "../src/cron";
import { decayAll } from "../src/db/decay";
import { computeCoverage, computeToday, PLAN_DEFAULT_DAYS, PLAN_END_BUFFER_DAYS, PLAN_START } from "../src/db/readmodel";
import type { MasteryRow, MasteryState } from "../src/domain/mastery";
import { ERROR_WINDOW_DAYS } from "../src/domain/scheduler";
import { pinClock } from "./helpers/clock";

const db = env.DB;
const DAY = 86_400_000;
// Her timeline, not today's date: these fixtures are dated in spring 2027 and an attempt may
// not be future-dated (helpers/clock.ts says why).
pinClock("2027-01-15T12:00:00.000Z");

const NOW = new Date("2027-01-15T12:00:00.000Z");
const ago = (days: number, from = NOW) => new Date(from.getTime() - days * DAY).toISOString();
const ahead = (days: number, from = NOW) => new Date(from.getTime() + days * DAY).toISOString();

const getJson = async (path: string) => {
  const res = await (exports as unknown as { default: { fetch(r: Request): Promise<Response> } }).default.fetch(new Request(`http://x${path}`));
  expect(res.status).toBe(200);
  return (await res.json()) as any;
};

const SUBJECTS = ["4BI1", "4CH1", "4PH1", "J277"];

beforeEach(async () => {
  for (const t of ["mark_loss", "mark_reading", "attempt_statement", "exam_paper", "question_attempt", "question", "paper", "mastery", "error_category", "spec_statement"]) {
    await db.prepare(`DELETE FROM ${t}`).run();
  }
  await db.batch([
    db.prepare("INSERT INTO paper (id, subject, series, paper_code) VALUES (1,'4BI1','2027-01','P1')"),
    db.prepare("INSERT INTO error_category (key, label, subject_family) VALUES ('sig_figs','s','maths')"),
  ]);
});

let paperSeq = 0;
const stmt = (id: number, subject: string, p1 = 0, active = 1) =>
  db.prepare("INSERT INTO spec_statement (id, subject, code, text, topic_path, assessed_on_paper_1, active) VALUES (?,?,?,?,?,?,?)")
    .bind(id, subject, `c${id}`, `text ${id}`, "topic", p1, active).run();
const exam = (subject: string, code: string, date: string, verified: boolean) =>
  db.prepare("INSERT INTO exam_paper (id, subject, paper_code, date, duration_minutes, max_marks, verified) VALUES (?,?,?,?,90,80,?)")
    .bind(++paperSeq + 100, subject, code, date, verified ? 1 : 0).run();
const setMastery = (statementId: number, state: MasteryState, o: Partial<MasteryRow> = {}) =>
  saveMastery(db, {
    statementId, state, lastCorrectAt: null, lastTimedCorrectAt: null, lastAttemptAt: null, lastFailureAt: null,
    updatedAt: "2027-01-01T00:00:00.000Z", ...o,
  });
const stateOf = async (id: number) => (await getMastery(db, id)).state;
let qn = 0;
const attempt = (o: Partial<AttemptInput> & { statementId?: number; correct?: boolean } = {}): AttemptInput => {
  const { statementId, correct, ...rest } = o;
  return {
    paperId: 1, questionNumber: `q${++qn}`, at: ago(1), conditions: "closed_timed", marksAvailable: 2, marksAwarded: 2,
    questionType: "short", origin: "manual",
    ...(statementId ? { statements: [{ statementId, correct: correct ?? true }] } : {}), ...rest,
  };
};
const seedFour = async () => {
  await stmt(1, "4BI1"); await stmt(2, "4BI1"); await stmt(3, "4CH1"); await stmt(4, "4PH1"); await stmt(5, "4PH1"); await stmt(6, "4PH1"); await stmt(7, "J277", 1);
};

describe("GET /api/coverage", () => {
  it("reports coverage per subject and never pools subjects", async () => {
    await seedFour();
    const c = await getJson("/api/coverage");
    expect(Object.keys(c)).toEqual(expect.arrayContaining(["4BI1", "4CH1", "4PH1", "J277"]));
    expect(c.total).toBeUndefined();
    // No pooled key of any name: the top level is exactly the subjects.
    expect(Object.keys(c).sort()).toEqual([...SUBJECTS].sort());
    // Each subject counts only its own statements (a pooled count would be 7 everywhere).
    expect(c["4BI1"].statements).toBe(2);
    expect(c["4CH1"].statements).toBe(1);
    expect(c["4PH1"].statements).toBe(3);
    expect(c.J277.statements).toBe(1);
  });

  it("reports coverage against a planned trajectory, not against zero", async () => {
    await seedFour();
    const c = await getJson("/api/coverage");
    expect(c["4BI1"]).toHaveProperty("onTrack");
    expect(c["4BI1"]).toHaveProperty("targetByNow");
  });

  it("counts mastery states per subject, ignoring inactive statements", async () => {
    await seedFour();
    await stmt(8, "4BI1", 0, 0);
    await setMastery(1, "retained", { lastCorrectAt: ago(1), lastTimedCorrectAt: ago(1) });
    await setMastery(2, "attempted");
    await setMastery(8, "retained", { lastCorrectAt: ago(1), lastTimedCorrectAt: ago(1) });
    const c = await computeCoverage(db, NOW);
    expect(c["4BI1"]).toMatchObject({ statements: 2, unseen: 0, attempted: 1, retained: 1, started: 2 });
  });

  describe("trajectory", () => {
    const ten = async () => {
      for (let i = 1; i <= 10; i++) await stmt(i, "4BI1");
    };
    const startedN = async (n: number) => {
      for (let i = 1; i <= n; i++) await setMastery(i, "attempted");
    };
    const at = (fraction: number) => new Date(PLAN_START.getTime() + fraction * PLAN_DEFAULT_DAYS * DAY);

    it("the target rises with the plan: zero at the start, everything at the end", async () => {
      await ten();
      expect((await computeCoverage(db, PLAN_START))["4BI1"].targetByNow).toBe(0);
      expect((await computeCoverage(db, at(0.5)))["4BI1"].targetByNow).toBe(5);
      expect((await computeCoverage(db, at(1)))["4BI1"].targetByNow).toBe(10);
      expect((await computeCoverage(db, at(2)))["4BI1"].targetByNow).toBe(10);
    });

    it("onTrack compares progress to the target, so falling behind is visible and getting ahead is too", async () => {
      await ten();
      await startedN(4);
      expect((await computeCoverage(db, at(0.5)))["4BI1"].onTrack).toBe(false);
      await setMastery(5, "attempted");
      expect((await computeCoverage(db, at(0.5)))["4BI1"].onTrack).toBe(true);
      await startedN(9);
      expect((await computeCoverage(db, at(0.5)))["4BI1"].onTrack).toBe(true);
      // At the start of the plan she is not behind with nothing done.
      await db.prepare("DELETE FROM mastery").run();
      expect((await computeCoverage(db, PLAN_START))["4BI1"].onTrack).toBe(true);
      // ...and at the end with nothing done she is.
      expect((await computeCoverage(db, at(1)))["4BI1"].onTrack).toBe(false);
    });

    it("the plan end is anchored per subject to its EARLIEST paper minus the buffer, so verifying a date changes the label and never the number", async () => {
      await ten();
      await stmt(11, "4CH1");
      await exam("4BI1", "4BI1/02", "2027-06-01T09:00:00.000Z", false);
      await exam("4BI1", "4BI1/01", "2027-05-11T09:00:00.000Z", false); // earliest
      await exam("4CH1", "4CH1/01", "2027-06-20T09:00:00.000Z", false);
      const expected = new Date(Date.parse("2027-05-11T09:00:00.000Z") - PLAN_END_BUFFER_DAYS * DAY).toISOString();
      const before = (await computeCoverage(db, NOW))["4BI1"];
      expect(before.planEnd).toBe(expected);
      expect(before.planEndSource).toBe("unverified");
      // Other subjects' papers do not move it.
      expect((await computeCoverage(db, NOW))["4CH1"].planEnd).not.toBe(expected);
      await db.prepare("UPDATE exam_paper SET verified = 1 WHERE subject = '4BI1'").run();
      const after = (await computeCoverage(db, NOW))["4BI1"];
      expect(after.planEnd).toBe(before.planEnd);
      expect(after.targetByNow).toBe(before.targetByNow);
      expect(after.onTrack).toBe(before.onTrack);
      expect(after.planEndSource).toBe("verified");
    });

    // The "still ahead" filter behind nextExam was untested: a mutation that let a paper she has
    // already sat report as the next one survived, which would tell her an exam that is behind her
    // is coming and would contradict the queue.
    it("nextExam is the earliest paper STILL AHEAD, never one already sat", async () => {
      await ten();
      await exam("4BI1", "4BI1/01", ago(30), true); // sat a month ago
      await exam("4BI1", "4BI1/02", ahead(40), true);
      const c = (await computeCoverage(db, NOW))["4BI1"];
      expect(c.nextExam).toEqual({ paperNumber: 2, date: ahead(40), verified: true });
      // and with nothing ahead at all it says so rather than naming a past paper
      await db.prepare("UPDATE exam_paper SET date = ? WHERE paper_code = '4BI1/02'").bind(ago(10)).run();
      expect((await computeCoverage(db, NOW))["4BI1"].nextExam).toBeNull();
    });

    it("with no exam rows the plan falls back to the default length, and dates count as unverified", async () => {
      await ten();
      const c = (await computeCoverage(db, NOW))["4BI1"];
      expect(c.planEnd).toBe(new Date(PLAN_START.getTime() + PLAN_DEFAULT_DAYS * DAY).toISOString());
      expect(c.planEndSource).toBe("default");
      expect(c.datesUnverified).toBe(true);
    });
  });
});

describe("the nightly decay job", () => {
  it("the nightly job decays stale statements", async () => {
    await stmt(1, "4BI1");
    await setMastery(1, "correct", { lastCorrectAt: "2020-01-01T09:00:00.000Z" });
    await runScheduled(env);
    expect(await stateOf(1)).toBe("decayed");
  });

  it("leaves fresh statements, unseen statements and the attempt history alone", async () => {
    await stmt(1, "4BI1"); await stmt(2, "4BI1"); await stmt(3, "4BI1");
    await setMastery(1, "correct", { lastCorrectAt: ago(1), lastAttemptAt: ago(1), lastFailureAt: ago(5) });
    await setMastery(2, "correct", { lastCorrectAt: ago(400), lastAttemptAt: ago(400), lastFailureAt: ago(500) });
    await runScheduled(env, NOW);
    expect(await stateOf(1)).toBe("correct");
    expect(await stateOf(3)).toBe("unseen");
    const r = await getMastery(db, 2);
    expect(r.state).toBe("decayed");
    expect(r.lastAttemptAt).toBe(ago(400));
    expect(r.lastFailureAt).toBe(ago(500));
  });

  it("does not overwrite a row a fold updated after the cron's snapshot read", async () => {
    await stmt(1, "4BI1");
    await setMastery(1, "correct", { lastCorrectAt: "2020-01-01T09:00:00.000Z" });
    // Simulate a fold landing between decayAll's SELECT and its UPDATE.
    const racing = {
      prepare: (q: string) => db.prepare(q),
      batch: async (stmts: D1PreparedStatement[]) => {
        await db.prepare("UPDATE mastery SET state = 'correct', last_correct_at = ?, updated_at = ? WHERE statement_id = 1").bind(ago(0), ago(0)).run();
        return db.batch(stmts);
      },
    } as unknown as D1Database;
    await decayAll(racing, NOW);
    expect(await stateOf(1)).toBe("correct");
    expect((await getMastery(db, 1)).lastCorrectAt).toBe(ago(0));
  });

  it("does not overwrite a BACKDATED fold: one dated before updated_at changes state but not updated_at", async () => {
    await stmt(1, "4BI1");
    await setMastery(1, "correct", { lastCorrectAt: "2020-01-01T09:00:00.000Z", lastTimedCorrectAt: "2020-01-01T09:00:00.000Z", updatedAt: "2027-01-01T00:00:00.000Z" });
    // A late-logged failure dated before updated_at: nextState keeps updated_at (laterIso),
    // clears the timed anchor and demotes to `attempted`.
    const racing = {
      prepare: (q: string) => db.prepare(q),
      batch: async (stmts: D1PreparedStatement[]) => {
        await db
          .prepare("UPDATE mastery SET state = 'attempted', last_timed_correct_at = NULL, last_failure_at = '2026-12-20T09:00:00.000Z' WHERE statement_id = 1")
          .run();
        return db.batch(stmts);
      },
    } as unknown as D1Database;
    await decayAll(racing, NOW);
    const r = await getMastery(db, 1);
    expect(r.state).toBe("attempted");
    expect(r.updatedAt).toBe("2027-01-01T00:00:00.000Z");
  });

  // Each anchor clause of the guard needs its own race: a racing write that changes ONLY that
  // column (state and updated_at untouched) must still stop the stale `decayed` landing.
  const raceOnly = (sql: string): D1Database =>
    ({
      prepare: (q: string) => db.prepare(q),
      batch: async (stmts: D1PreparedStatement[]) => {
        await db.prepare(sql).run();
        return db.batch(stmts);
      },
    }) as unknown as D1Database;

  it("does not overwrite a retained row whose ONLY change is a backdated timed fold moving last_timed_correct_at", async () => {
    await stmt(1, "4BI1");
    await setMastery(1, "retained", { lastCorrectAt: "2020-01-02T09:00:00.000Z", lastTimedCorrectAt: "2020-01-01T09:00:00.000Z", updatedAt: "2027-01-01T00:00:00.000Z" });
    await decayAll(raceOnly(`UPDATE mastery SET last_timed_correct_at = '${ago(1)}' WHERE statement_id = 1`), NOW);
    const r = await getMastery(db, 1);
    expect(r.state).toBe("retained");
    expect(r.lastTimedCorrectAt).toBe(ago(1));
  });

  it("does not overwrite a correct row whose ONLY change is last_correct_at", async () => {
    await stmt(1, "4BI1");
    await setMastery(1, "correct", { lastCorrectAt: "2020-01-01T09:00:00.000Z", updatedAt: "2027-01-01T00:00:00.000Z" });
    await decayAll(raceOnly(`UPDATE mastery SET last_correct_at = '${ago(1)}' WHERE statement_id = 1`), NOW);
    const r = await getMastery(db, 1);
    expect(r.state).toBe("correct");
    expect(r.lastCorrectAt).toBe(ago(1));
  });

  it("is wired as the Worker's scheduled handler", async () => {
    const mod = (await import("../src/index")).default as any;
    expect(typeof mod.scheduled).toBe("function");
    await stmt(1, "4BI1");
    await setMastery(1, "correct", { lastCorrectAt: "2020-01-01T09:00:00.000Z" });
    const pending: Promise<unknown>[] = [];
    await mod.scheduled({ scheduledTime: NOW.getTime(), cron: "x" }, env, { waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException() {} });
    await Promise.all(pending);
    expect(await stateOf(1)).toBe("decayed");
  });

  describe("interval derivation: the same as the attempt fold", () => {
    // Subject A's own exam is 20 days out, subject B's is 200. A statement last correct 10
    // days ago is stale for A (interval ~4.5d) and fresh for B (28d). If the cron used every
    // paper in the table, B would decay at A's pace.
    const world = async () => {
      await stmt(1, "4PH1"); await stmt(2, "4PH1"); await stmt(3, "4CH1"); await stmt(4, "4CH1");
      await exam("4PH1", "4PH1/1", ahead(20), true);
      await exam("4PH1", "4PH1/2", ahead(25), true);
      await exam("4CH1", "4CH1/1", ahead(200), true);
      await exam("4CH1", "4CH1/2", ahead(205), true);
    };

    it("uses each statement's OWN subject's papers: the later subject does not decay at the earliest subject's pace", async () => {
      await world();
      for (const id of [2, 4]) await recordAttempt(db, attempt({ statementId: id, at: ago(10) }));
      expect([await stateOf(2), await stateOf(4)]).toEqual(["correct", "correct"]);
      await runScheduled(env, NOW);
      expect(await stateOf(2)).toBe("decayed");
      expect(await stateOf(4)).toBe("correct");
    });

    it("agrees with the fold: a statement the cron decays is one the fold would also have decayed", async () => {
      await world();
      // 1 and 3 go through the fold (a second timed pass now, 10 days after the first);
      // 2 and 4 are identical copies that go through the cron instead.
      for (const id of [1, 2, 3, 4]) await recordAttempt(db, attempt({ statementId: id, at: ago(10) }));
      for (const id of [1, 3]) await recordAttempt(db, attempt({ statementId: id, at: NOW.toISOString() }));
      await runScheduled(env, NOW);
      const fold = { 1: await stateOf(1), 3: await stateOf(3) };
      const cron = { 2: await stateOf(2), 4: await stateOf(4) };
      // The fold only certifies `retained` if it judged the earlier pass still fresh.
      expect(fold[1]).toBe("correct");
      expect(fold[3]).toBe("retained");
      expect(cron[2] === "decayed").toBe(fold[1] !== "retained");
      expect(cron[4] === "decayed").toBe(fold[3] !== "retained");
    });

    it("sciences: Paper 2 assesses ALL content, so a Paper 1 statement is still alive after its own Paper 1", async () => {
      await stmt(1, "4PH1", 1);
      await exam("4PH1", "4PH1/1", ago(30), true); // Paper 1 already sat
      await exam("4PH1", "4PH1/2", ahead(200), true); // Paper 2 far off: interval 28d
      await setMastery(1, "correct", { lastCorrectAt: ago(24) });
      await runScheduled(env, NOW);
      expect(await stateOf(1)).toBe("correct");
    });

    it("J277: papers split, so a Paper 1 statement ignores Paper 2's date", async () => {
      await stmt(1, "J277", 1);
      await exam("J277", "J277/01", ahead(200), true);
      await exam("J277", "J277/02", ahead(20), true); // would give a 4.5d interval if wrongly included
      await setMastery(1, "correct", { lastCorrectAt: ago(24) });
      await runScheduled(env, NOW);
      expect(await stateOf(1)).toBe("correct");
    });

    it("never trusts an unverified date: a near unverified exam does not tighten the interval", async () => {
      await stmt(1, "4BI1");
      await exam("4BI1", "4BI1/1", ahead(5), false);
      await exam("4BI1", "4BI1/2", ahead(6), false);
      await setMastery(1, "correct", { lastCorrectAt: ago(10) }); // default interval ~20d
      await runScheduled(env, NOW);
      expect(await stateOf(1)).toBe("correct");
      // Control: the same date, once verified, DOES tighten it.
      await db.prepare("UPDATE exam_paper SET verified = 1").run();
      await runScheduled(env, NOW);
      expect(await stateOf(1)).toBe("decayed");
    });
  });
});

describe("GET /api/today", () => {
  it("returns a queue with the statement's display fields", async () => {
    await seedFour();
    const t = await getJson("/api/today");
    expect(Array.isArray(t.items)).toBe(true);
    expect(t.items.length).toBeGreaterThan(0);
    expect(t.items[0]).toMatchObject({ statementId: expect.any(Number), action: expect.any(String), reason: expect.any(String), subject: expect.any(String), code: expect.any(String), text: expect.any(String) });
  });

  it("rejects a non-positive capacity", async () => {
    for (const m of ["0", "-5", "abc"]) {
      const res = await (exports as unknown as { default: { fetch(r: Request): Promise<Response> } }).default.fetch(new Request(`http://x/api/today?minutes=${m}`));
      expect(res.status).toBe(400);
    }
  });

  it("carries datesUnverified through for statements whose proximity rests on unverified dates only", async () => {
    await stmt(1, "4BI1"); await stmt(2, "4CH1");
    await exam("4BI1", "4BI1/1", ahead(100), false);
    await exam("4BI1", "4BI1/2", ahead(101), false);
    await exam("4CH1", "4CH1/1", ahead(100), true);
    await exam("4CH1", "4CH1/2", ahead(101), true);
    const q = (await computeToday(db, NOW, 120)).items;
    expect(q.find((i) => i.statementId === 1)?.datesUnverified).toBe(true);
    expect(q.find((i) => i.statementId === 2)?.datesUnverified).toBeFalsy();
    // ...and it survives the HTTP layer.
    const t = await getJson("/api/today?minutes=600");
    expect(t.items.find((i: any) => i.statementId === 1).datesUnverified).toBe(true);
  });

  it("flags unverified dates on the subject's coverage too", async () => {
    await stmt(1, "4BI1"); await stmt(2, "4CH1");
    await exam("4BI1", "4BI1/1", ahead(100), false);
    await exam("4CH1", "4CH1/1", ahead(100), true);
    const c = await computeCoverage(db, NOW);
    expect(c["4BI1"].datesUnverified).toBe(true);
    expect(c["4CH1"].datesUnverified).toBe(false);
  });

  it("a retained topic she is actively revising untimed says 'needs a timed check', never 'forgotten'", async () => {
    await stmt(1, "4BI1");
    await setMastery(1, "retained", { lastCorrectAt: ago(2), lastTimedCorrectAt: ago(50) });
    const item = (await computeToday(db, NOW, 60)).items.find((i) => i.statementId === 1)!;
    expect(item.reason).toMatch(/timed check/i);
    expect(item.reason).not.toMatch(/forgot|forgotten|forget/i);
  });

  it("no decayed item, whatever its history, is described as forgetting", async () => {
    await stmt(1, "4BI1"); await stmt(2, "4BI1"); await stmt(3, "4BI1");
    await setMastery(1, "decayed", { lastCorrectAt: ago(2), lastTimedCorrectAt: null });
    await setMastery(2, "decayed", { lastCorrectAt: ago(90), lastTimedCorrectAt: ago(90) });
    await setMastery(3, "decayed", { lastCorrectAt: null });
    const items = (await computeToday(db, NOW, 600)).items;
    expect(items).toHaveLength(3);
    for (const i of items) expect(i.reason).not.toMatch(/forgot|forgotten|forget|lost/i);
  });

  it("applies decay as of now, so the queue is right even before the cron has run", async () => {
    await stmt(1, "4BI1"); await stmt(2, "4BI1");
    await setMastery(1, "correct", { lastCorrectAt: ago(300) });
    await setMastery(2, "correct", { lastCorrectAt: ago(300) });
    expect((await computeCoverage(db, NOW))["4BI1"]).toMatchObject({ decayed: 2, correct: 0 });
    // Nothing was written: the stored state is untouched until the cron persists it.
    expect(await stateOf(1)).toBe("correct");
  });

  it("read-time decay uses each statement's OWN subject's interval (near exam: decayed; far exam: still correct)", async () => {
    await stmt(1, "4PH1"); await stmt(2, "4CH1");
    await exam("4PH1", "4PH1/1", ahead(20), true);
    await exam("4PH1", "4PH1/2", ahead(25), true);
    await exam("4CH1", "4CH1/1", ahead(200), true);
    await exam("4CH1", "4CH1/2", ahead(205), true);
    await setMastery(1, "correct", { lastCorrectAt: ago(10) });
    await setMastery(2, "correct", { lastCorrectAt: ago(10) });
    const c = await computeCoverage(db, NOW);
    expect(c["4PH1"]).toMatchObject({ decayed: 1, correct: 0 });
    expect(c["4CH1"]).toMatchObject({ decayed: 0, correct: 1 });
    const items = (await computeToday(db, NOW, 600)).items;
    expect(items.find((i) => i.statementId === 1)).toMatchObject({ action: "retrieve" }); // decayed, not an untimed-recent paper check
    expect(items.find((i) => i.statementId === 2)).toBeUndefined(); // correct and not yet due
  });

  describe("AI drafts affect nothing until the student confirms", () => {
    const pendingLosses = (statementId: number) =>
      attempt({ origin: "ai_pending", marksAvailable: 3, marksAwarded: 0, conditions: "closed_untimed", losses: [{ statementId, errorCategory: "sig_figs" }, { statementId, errorCategory: "sig_figs" }, { statementId, errorCategory: "sig_figs" }] });

    it("a pending draft does not form an error cluster, move coverage, or change the queue", async () => {
      await stmt(1, "4BI1");
      const before = await computeToday(db, NOW, 60);
      const covBefore = await computeCoverage(db, NOW);
      await recordAttempt(db, pendingLosses(1));
      await recordAttempt(db, attempt({ origin: "ai_pending", statementId: 1, correct: true }));
      expect(await computeToday(db, NOW, 60)).toEqual(before);
      expect(await computeCoverage(db, NOW)).toEqual(covBefore);
      const item = before.items.find((i) => i.statementId === 1)!;
      expect(item.action).toBe("learn");
    });

    it("positive control: once confirmed, the same draft does drive the queue and coverage", async () => {
      await stmt(1, "4BI1");
      const id = await recordAttempt(db, pendingLosses(1));
      await confirmAttempt(db, id);
      const item = (await computeToday(db, NOW, 60)).items.find((i) => i.statementId === 1)!;
      expect(item.action).toBe("drill");
      expect((await computeCoverage(db, NOW))["4BI1"].attempted).toBe(1);
    });
  });
});

// ---- IMPORTANT 3 (final review): error clusters must expire ----
// The loss query took the last 10 losses with no time window at all, and describe() checks the
// cluster before the state. So a `retained` statement answered correctly under timed conditions
// eleven days ago read "Keeps going wrong the same way (sig figs, 3 recent)" - both claims false.
describe("error clusters expire", () => {
  const lossAttempt = (statementId: number, at: string) =>
    attempt({
      at, marksAvailable: 3, marksAwarded: 0, conditions: "closed_untimed", origin: "manual",
      losses: [
        { statementId, errorCategory: "sig_figs" },
        { statementId, errorCategory: "sig_figs" },
        { statementId, errorCategory: "sig_figs" },
      ],
    });
  const itemFor = async (id: number) => (await computeToday(db, NOW, 600)).items.find((i) => i.statementId === id);

  it("a fresh cluster still drills, and says how many in how many days", async () => {
    await stmt(1, "4BI1");
    await recordAttempt(db, lossAttempt(1, ago(2)));
    const item = (await itemFor(1))!;
    expect(item.action).toBe("drill");
    expect(item.reason).toMatch(/sig figs, 3 in the last \d+ days/);
  });

  it("losses older than the window are history, not a habit: no drill", async () => {
    await stmt(1, "4BI1");
    await recordAttempt(db, lossAttempt(1, ago(ERROR_WINDOW_DAYS + 3)));
    const item = (await itemFor(1))!;
    expect(item.action).not.toBe("drill");
    expect(item.reason).not.toMatch(/Keeps going wrong/);
  });

  it("a correct closed-book attempt after the losses drops the cluster", async () => {
    await stmt(1, "4BI1");
    // Both inside the error window, so the TIME bound alone would leave the cluster standing:
    // what clears it is her getting the statement right closed-book afterwards. The statement is
    // still due (and so still in the queue), so the reason it carries is observable.
    await recordAttempt(db, lossAttempt(1, ago(20)));
    expect((await itemFor(1))!.action).toBe("drill"); // positive control: it IS a cluster
    await recordAttempt(db, attempt({ statementId: 1, correct: true, at: ago(19), conditions: "closed_untimed" }));
    const item = (await itemFor(1))!;
    expect(await stateOf(1)).toBe("correct");
    expect(item.action).toBe("paper");
    expect(item.reason).not.toMatch(/Keeps going wrong|sig figs/);
  });

  it("losses AFTER the last correct attempt still count: getting it right once does not clear the habit for ever", async () => {
    await stmt(1, "4BI1");
    await recordAttempt(db, attempt({ statementId: 1, correct: true, at: ago(12), conditions: "closed_timed" }));
    await recordAttempt(db, lossAttempt(1, ago(4)));
    expect((await itemFor(1))!.action).toBe("drill");
  });

  it("a stale cluster does not inflate the score either", async () => {
    await stmt(1, "4BI1");
    await stmt(2, "4BI1");
    await recordAttempt(db, lossAttempt(1, ago(ERROR_WINDOW_DAYS + 3)));
    await recordAttempt(db, attempt({ statementId: 2, correct: false, at: ago(ERROR_WINDOW_DAYS + 3), marksAwarded: 0, conditions: "closed_untimed" }));
    const items = (await computeToday(db, NOW, 600)).items;
    const [a, b] = [1, 2].map((id) => items.find((i) => i.statementId === id)!);
    expect(a.action).toBe(b.action);
  });
});

// The Drill card's own record control writes a `timed` attempt (design 7.3's table), which moves
// no mastery state by design. If only closed-book attempts cleared a cluster, the drill card would
// stand for the whole window however many times she did it - Critical 1's dead queue again, in one
// card. A cluster is a claim about a recurring error, and the losses that build it are counted from
// attempts of every condition, so an attempt she got right under any condition can falsify it.
describe("a drill she has done stops being drilled", () => {
  const lossAttempt = (statementId: number, at: string) =>
    attempt({
      at, marksAvailable: 3, marksAwarded: 0, conditions: "closed_untimed", origin: "manual",
      losses: [
        { statementId, errorCategory: "sig_figs" },
        { statementId, errorCategory: "sig_figs" },
        { statementId, errorCategory: "sig_figs" },
      ],
    });
  it("a correct TIMED attempt after the losses clears the cluster", async () => {
    await stmt(1, "4BI1");
    await recordAttempt(db, lossAttempt(1, ago(3)));
    const drill = (await computeToday(db, NOW, 600)).items.find((i) => i.statementId === 1)!;
    expect(drill.action).toBe("drill"); // positive control
    await recordAttempt(db, attempt({ statementId: 1, correct: true, at: ago(2), conditions: "timed", marksAvailable: 1, marksAwarded: 1 }));
    const after = (await computeToday(db, NOW, 600)).items.find((i) => i.statementId === 1)!;
    expect(after.action).not.toBe("drill");
    // ...and the statement has NOT been credited with knowing anything: `timed` is not evidence.
    expect(await stateOf(1)).toBe("attempted");
  });

  it("but getting it wrong again rebuilds it", async () => {
    await stmt(1, "4BI1");
    await recordAttempt(db, lossAttempt(1, ago(6)));
    await recordAttempt(db, attempt({ statementId: 1, correct: true, at: ago(5), conditions: "timed", marksAvailable: 1, marksAwarded: 1 }));
    await recordAttempt(db, lossAttempt(1, ago(2)));
    expect((await computeToday(db, NOW, 600)).items.find((i) => i.statementId === 1)!.action).toBe("drill");
  });
});
