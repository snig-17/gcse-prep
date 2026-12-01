import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { MasteryRow } from "../src/domain/mastery";
import { applyDecay } from "../src/domain/mastery";
import {
  FUTURE_SLACK_MS,
  confirmAttempt,
  listPending,
  paperNumberOf,
  recentErrors,
  recomputeMastery,
  recordAttempt,
  recordSelfTest,
  ValidationError,
  type AttemptInput,
} from "../src/db/attempts";
import { decayAll } from "../src/db/decay";
import { getMastery, listMastery, saveMastery } from "../src/db/mastery";
import { DEFAULT_DAYS_TO_EXAM, intervalDays } from "../src/domain/spacing";
import { pinClock } from "./helpers/clock";

const db = env.DB;
// Her timeline, not today's date: these fixtures are dated in spring 2027 and an attempt may
// not be future-dated (helpers/clock.ts says why).
pinClock("2027-05-10T00:00:00.000Z");

const D = (day: number, h = 9) => `2027-03-${String(day).padStart(2, "0")}T${String(h).padStart(2, "0")}:30:00.000Z`;

beforeEach(async () => {
  for (const t of ["mark_loss", "mark_reading", "attempt_statement", "exam_paper", "question_attempt", "question", "paper", "mastery", "error_category", "spec_statement"]) {
    await db.prepare(`DELETE FROM ${t}`).run();
  }
  await db.batch([
    db.prepare("INSERT INTO spec_statement (id, subject, code, text, topic_path) VALUES (1,'maths','1.1','a','t'),(2,'maths','1.2','b','t'),(3,'maths','1.3','c','t')"),
    db.prepare("INSERT INTO paper (id, subject, series, paper_code) VALUES (1,'maths','2027-03','P1')"),
    db.prepare("INSERT INTO error_category (key, label, subject_family) VALUES ('sig_figs','s','maths'),('missing_unit','m','maths'),('command_word_ignored','c','maths')"),
  ]);
});

let qn = 0;
const base = (o: Partial<AttemptInput>): AttemptInput => ({
  paperId: 1, questionNumber: `q${++qn}`, at: D(1), conditions: "closed_timed", marksAvailable: 2, marksAwarded: 2,
  questionType: "short", origin: "manual", ...o,
});
const manual = (o: Partial<AttemptInput> & { statementId?: number; correct?: boolean } = {}): AttemptInput => {
  const { statementId, correct, ...rest } = o;
  return base({ origin: "manual", ...(statementId ? { statements: [{ statementId, correct: correct ?? true }] } : {}), ...rest });
};
const aiDraft = (o: Partial<AttemptInput> & { statementId?: number; correct?: boolean } = {}): AttemptInput =>
  manual({ ...o, origin: "ai_pending" });
const masteryOf = async (id: number) => (await getMastery(db, id)).state;
const countLosses = async (attemptId: number) =>
  (await db.prepare("SELECT COUNT(*) AS n FROM mark_loss WHERE question_attempt_id = ?").bind(attemptId).first<{ n: number }>())!.n;

describe("the confirmation gate", () => {
  it("does not let a pending AI attempt touch mastery", async () => {
    await recordAttempt(db, aiDraft({ statementId: 1, correct: true }));
    expect(await masteryOf(1)).toBe("unseen");
  });

  it("applies mastery only once the student confirms", async () => {
    const id = await recordAttempt(db, aiDraft({ statementId: 1, correct: true, conditions: "closed_timed" }));
    expect(await masteryOf(1)).toBe("unseen");
    await confirmAttempt(db, id);
    expect(await masteryOf(1)).toBe("correct");
  });

  it("excludes pending rows from every mastery read", async () => {
    await recordAttempt(db, aiDraft({ statementId: 1, correct: true }));
    const { results } = await db.prepare("SELECT COUNT(*) AS n FROM mastery WHERE state <> 'unseen'").all<{ n: number }>();
    expect(results[0].n).toBe(0);
    expect((await db.prepare("SELECT COUNT(*) AS n FROM mastery").first<{ n: number }>())!.n).toBe(0);
    expect(await listMastery(db)).toEqual([]);
  });

  it("recomputeMastery itself ignores pending rows (the guard is in the read, not only the caller)", async () => {
    await recordAttempt(db, aiDraft({ statementId: 1, correct: true }));
    await recordAttempt(db, aiDraft({ statementId: 1, correct: false }));
    await recomputeMastery(db, [1]);
    expect(await listMastery(db)).toEqual([]);
    expect((await db.prepare("SELECT COUNT(*) AS n FROM attempt_statement WHERE applied = 1").first<{ n: number }>())!.n).toBe(0);
  });

  it("a pending failure does not demote an existing mastery state either", async () => {
    await recordAttempt(db, manual({ statementId: 1, correct: true, at: D(1) }));
    expect(await masteryOf(1)).toBe("correct");
    await recordAttempt(db, aiDraft({ statementId: 1, correct: false, at: D(2) }));
    const row = await getMastery(db, 1);
    expect(row.state).toBe("correct");
    expect(row.lastFailureAt).toBeNull();
  });

  it("pending rows are excluded from scheduler error input", async () => {
    await recordAttempt(db, aiDraft({ marksAvailable: 3, marksAwarded: 0, losses: [{ statementId: 1, errorCategory: "sig_figs" }] }));
    expect((await recentErrors(db, [1])).get(1)).toEqual([]);
    const id = await recordAttempt(db, aiDraft({ marksAvailable: 3, marksAwarded: 0, losses: [{ statementId: 1, errorCategory: "sig_figs" }] }));
    await confirmAttempt(db, id);
    expect((await recentErrors(db, [1])).get(1)).toEqual(["sig_figs"]);
  });

  it("confirm flips origin before recomputing: the row is ai_confirmed and applied exactly once", async () => {
    const id = await recordAttempt(db, aiDraft({ statementId: 1, correct: true }));
    await confirmAttempt(db, id);
    const qa = await db.prepare("SELECT origin FROM question_attempt WHERE id = ?").bind(id).first<{ origin: string }>();
    expect(qa!.origin).toBe("ai_confirmed");
    const before = await getMastery(db, 1);
    await recomputeMastery(db, [1]); // idempotent
    expect(await getMastery(db, 1)).toEqual(before);
    await expect(confirmAttempt(db, id)).rejects.toThrow(/not a pending draft/);
  });

  it("confirming a manual (or unknown) attempt is refused", async () => {
    const id = await recordAttempt(db, manual({ statementId: 1 }));
    await expect(confirmAttempt(db, id)).rejects.toThrow(/not a pending draft/);
    await expect(confirmAttempt(db, 9999)).rejects.toThrow(/not a pending draft/);
  });

  it("edits are applied on confirm, and origin cannot be edited", async () => {
    const id = await recordAttempt(db, aiDraft({ statementId: 1, correct: true }));
    await confirmAttempt(db, id, { statements: [{ statementId: 1, correct: false }] });
    expect((await getMastery(db, 1)).state).toBe("attempted");
    const id2 = await recordAttempt(db, aiDraft({ statementId: 2, correct: true }));
    await expect(confirmAttempt(db, id2, { origin: "manual" })).rejects.toThrow(/origin/);
    expect(await masteryOf(2)).toBe("unseen");
  });

  it("listPending returns only drafts, and a confirmed one leaves the queue", async () => {
    await recordAttempt(db, manual({ statementId: 1 }));
    const id = await recordAttempt(db, aiDraft({ statementId: 2, correct: false, marksAvailable: 2, marksAwarded: 1, losses: [{ statementId: 2, errorCategory: "missing_unit" }] }));
    const p = await listPending(db);
    expect(p.map((x) => x.id)).toEqual([id]);
    expect(p[0].losses).toEqual([{ statementId: 2, errorCategory: "missing_unit" }]);
    await confirmAttempt(db, id);
    expect(await listPending(db)).toEqual([]);
  });

  it("an AI draft cannot be recorded as ai_confirmed", async () => {
    await expect(recordAttempt(db, { ...aiDraft({ statementId: 1 }), origin: "ai_confirmed" as never })).rejects.toThrow(/origin/);
  });
});

describe("recording", () => {
  it("records one mark_loss row per lost mark", async () => {
    const id = await recordAttempt(db, manual({ marksAvailable: 4, marksAwarded: 1, losses: [
      { statementId: 1, errorCategory: "sig_figs" },
      { statementId: 1, errorCategory: "missing_unit" },
      { statementId: 2, errorCategory: "command_word_ignored" },
    ] }));
    expect(await countLosses(id)).toBe(3);
    expect((await db.prepare("SELECT COUNT(*) AS n FROM question_attempt").first<{ n: number }>())!.n).toBe(1);
  });

  it("losses fail the statements they name, even if the caller said correct", async () => {
    await recordAttempt(db, manual({ marksAvailable: 2, marksAwarded: 1, statements: [{ statementId: 1, correct: true }], losses: [{ statementId: 1, errorCategory: "sig_figs" }] }));
    expect((await getMastery(db, 1)).state).toBe("attempted");
  });

  it("rejects more losses than lost marks, and unknown categories leave nothing behind", async () => {
    await expect(recordAttempt(db, manual({ marksAvailable: 2, marksAwarded: 1, losses: [{ statementId: 1, errorCategory: "sig_figs" }, { statementId: 1, errorCategory: "sig_figs" }] }))).rejects.toThrow(/lost/);
    await expect(recordAttempt(db, manual({ marksAvailable: 2, marksAwarded: 1, losses: [{ statementId: 1, errorCategory: "nope" }] }))).rejects.toThrow(/category/);
    expect((await db.prepare("SELECT COUNT(*) AS n FROM question_attempt").first<{ n: number }>())!.n).toBe(0);
    expect(await listMastery(db)).toEqual([]);
  });

  it.each(["2027-03-01", "2027-03-01T09:30:00", "yesterday", ""])("rejects a non-full-ISO timestamp %j", async (at) => {
    await expect(recordAttempt(db, manual({ statementId: 1, at }))).rejects.toThrow(/full ISO/);
  });

  it("stores a normalised full ISO instant with time of day", async () => {
    const id = await recordAttempt(db, manual({ statementId: 1, at: "2027-03-01T10:30:00+01:00" }));
    const r = await db.prepare("SELECT date FROM question_attempt WHERE id = ?").bind(id).first<{ date: string }>();
    expect(r!.date).toBe("2027-03-01T09:30:00.000Z");
  });

  it("timed/open attempts record but change nothing", async () => {
    await recordAttempt(db, manual({ statementId: 1, conditions: "open" }));
    await recordAttempt(db, manual({ statementId: 1, conditions: "timed" }));
    expect(await masteryOf(1)).toBe("unseen");
  });
});

describe("mastery persistence mapping", () => {
  // Typed against keyof MasteryRow: if the domain row gains a field this stops compiling, and
  // every value is distinct and non-null so a dropped column cannot hide behind a default.
  const full = {
    statementId: 3,
    state: "retained",
    lastCorrectAt: "2027-03-20T08:01:02.003Z",
    lastTimedCorrectAt: "2027-03-19T07:11:12.013Z",
    lastAttemptAt: "2027-03-21T06:21:22.023Z",
    lastFailureAt: "2027-03-18T05:31:32.033Z",
    updatedAt: "2027-03-22T04:41:42.043Z",
  } satisfies Record<keyof MasteryRow, unknown> as MasteryRow;

  it("round-trips EVERY MasteryRow field through the DB", async () => {
    await saveMastery(db, full);
    const back = await getMastery(db, 3);
    expect(back).toEqual(full);
    for (const k of Object.keys(full) as (keyof MasteryRow)[]) {
      expect(back[k], `field ${k} was dropped`).toEqual(full[k]);
      expect(back[k], `field ${k} came back null`).not.toBeNull();
    }
    expect(Object.keys(back).sort()).toEqual(Object.keys(full).sort());
  });

  it("writes last_attempt_at and last_failure_at to their own columns", async () => {
    await saveMastery(db, full);
    const raw = await db.prepare("SELECT last_attempt_at, last_failure_at FROM mastery WHERE statement_id = 3").first();
    expect(raw).toEqual({ last_attempt_at: full.lastAttemptAt, last_failure_at: full.lastFailureAt });
    // and the list read path maps them too
    expect(await listMastery(db)).toEqual([full]);
    // overwrite with nulls clears them (upsert writes every column)
    await saveMastery(db, { ...full, lastAttemptAt: null, lastFailureAt: null });
    expect(await getMastery(db, 3)).toEqual({ ...full, lastAttemptAt: null, lastFailureAt: null });
  });

  it("a failure persists lastFailureAt, so a same-instant right answer on the same statement stays voided", async () => {
    // Paper at one instant: wrong question then right timed question, same statement.
    await recordAttempt(db, manual({ statementId: 1, correct: true, at: D(1) })); // correct, anchor set
    await recordAttempt(db, manual({ statementId: 1, correct: false, at: D(10) }));
    expect((await getMastery(db, 1)).lastFailureAt).toBe(D(10));
    await recordAttempt(db, manual({ statementId: 1, correct: true, at: D(10) }));
    const row = await getMastery(db, 1);
    expect(row.state).toBe("correct");
    // voided by the persisted failure: no timed evidence from the paper she partly failed.
    // If lastFailureAt were dropped on write, this would be D(10).
    expect(row.lastTimedCorrectAt).toBeNull();
  });

  it("a persisted lastAttemptAt keeps a late-logged pass from moving the retention anchor", async () => {
    await recordAttempt(db, manual({ statementId: 1, correct: true, at: D(10) }));
    expect((await getMastery(db, 1)).lastAttemptAt).toBe(D(10));
    await recordAttempt(db, manual({ statementId: 1, correct: true, at: D(3) })); // logged late
    const row = await getMastery(db, 1);
    // If lastAttemptAt were dropped on write, the late pass would replace the anchor with D(3).
    expect(row.lastTimedCorrectAt).toBe(D(10));
    expect(row.lastAttemptAt).toBe(D(10));
  });

  it("a full attempt flow leaves every timestamp the machine sets in the DB", async () => {
    await recordAttempt(db, manual({ statementId: 1, correct: false, at: D(2) }));
    await recordAttempt(db, manual({ statementId: 1, correct: true, at: D(5) }));
    const row = await getMastery(db, 1);
    expect(row).toMatchObject({ lastFailureAt: D(2), lastAttemptAt: D(5), lastCorrectAt: D(5), lastTimedCorrectAt: D(5), state: "correct" });
  });

  it("decayAll writes only what applyDecay returns and never touches last_attempt_at / last_failure_at", async () => {
    const row: MasteryRow = { ...full, state: "correct" };
    await saveMastery(db, row);
    const now = new Date("2027-09-01T00:00:00.000Z");
    const expected = applyDecay(row, now, intervalDays(DEFAULT_DAYS_TO_EXAM)); // no exam rows: default interval
    expect(expected.state).toBe("decayed");
    expect(await decayAll(db, now)).toBe(1);
    const after = await getMastery(db, 3);
    expect(after).toEqual(expected);
    expect(after.lastAttemptAt).toBe(full.lastAttemptAt);
    expect(after.lastFailureAt).toBe(full.lastFailureAt);
    expect(await decayAll(db, now)).toBe(0);
  });

  it("a delayed-logged paper after a decay run still counts as timed evidence (decay does not move lastAttemptAt)", async () => {
    await recordAttempt(db, manual({ statementId: 1, correct: true, at: D(1) }));
    await decayAll(db, new Date("2027-04-30T00:00:00.000Z"));
    expect(await masteryOf(1)).toBe("decayed");
    await recordAttempt(db, manual({ statementId: 1, correct: true, at: D(20) })); // sat before decay, logged after
    expect((await getMastery(db, 1)).lastTimedCorrectAt).toBe(D(20));
  });
});

describe("fold safety (review round)", () => {
  const MAY = (d: number) => `2027-05-${String(d).padStart(2, "0")}T09:30:00.000Z`;
  const rawApplied = async () =>
    (await db.prepare("SELECT question_attempt_id AS a, applied FROM attempt_statement ORDER BY question_attempt_id").all<{ a: number; applied: number }>()).results;

  it("CRITICAL: unapplied stale evidence cannot be bridged across a decay gap into `retained` by one new paper", async () => {
    await recordAttempt(db, manual({ statementId: 1, correct: true, at: D(1) })); // March, correct, anchor D(1)
    // a failed/raced confirm leaves evidence applied = 0 although mastery already reflects it
    await db.prepare("UPDATE attempt_statement SET applied = 0").run();
    await decayAll(db, new Date("2027-05-01T00:00:00.000Z")); // overnight decay
    expect(await masteryOf(1)).toBe("decayed");
    await recordAttempt(db, manual({ statementId: 1, correct: true, at: MAY(2) })); // ONE new timed paper
    const row = await getMastery(db, 1);
    // fold is [stale March, new May]; without decay between folds this is `retained`.
    expect(row.state).toBe("correct");
    expect(row.lastTimedCorrectAt).toBe(MAY(2));
  });

  it("a confirm that lost a race rewrites nothing: guarded deletes/inserts, applied rows survive, distinct error", async () => {
    const id = await recordAttempt(db, aiDraft({ statementId: 1, correct: true }));
    // Both confirms pass the pending pre-check, then meet at the batch: the second must be a no-op.
    let arrived = 0;
    let release!: () => void;
    const barrier = new Promise<void>((r) => (release = r));
    const racy = {
      prepare: (q: string) => db.prepare(q),
      batch: async (s: D1PreparedStatement[]) => {
        if (arrived++ < 2) {
          if (arrived === 2) release();
          await barrier;
        }
        return db.batch(s);
      },
    } as unknown as D1Database;
    const [a, b] = await Promise.allSettled([
      confirmAttempt(racy, id),
      confirmAttempt(racy, id, { statements: [{ statementId: 1, correct: false }] }),
    ]);
    expect(a.status).toBe("fulfilled");
    expect(b.status).toBe("rejected");
    expect(String((b as PromiseRejectedResult).reason)).toMatch(/concurrent request; nothing was written/);
    expect(await rawApplied()).toEqual([{ a: id, applied: 1 }]);
    const st = await db.prepare("SELECT correct FROM attempt_statement WHERE question_attempt_id = ?").bind(id).all<{ correct: number }>();
    expect(st.results).toEqual([{ correct: 1 }]); // loser's edit not written
    expect(await masteryOf(1)).toBe("correct");
    // the other failure mode has a different message
    await expect(confirmAttempt(db, id)).rejects.toThrow(/not a pending draft/);
  });

  it("a confirm that lost a race leaves the winner's mark_loss rows intact", async () => {
    const id = await recordAttempt(db, aiDraft({ marksAvailable: 2, marksAwarded: 1, losses: [{ statementId: 1, errorCategory: "sig_figs" }] }));
    let arrived = 0;
    let release!: () => void;
    const barrier = new Promise<void>((r) => (release = r));
    const racy = {
      prepare: (q: string) => db.prepare(q),
      batch: async (s: D1PreparedStatement[]) => {
        if (arrived++ < 2) {
          if (arrived === 2) release();
          await barrier;
        }
        return db.batch(s);
      },
    } as unknown as D1Database;
    const [a, b] = await Promise.allSettled([confirmAttempt(racy, id), confirmAttempt(racy, id)]);
    expect([a.status, b.status]).toEqual(["fulfilled", "rejected"]);
    expect(await countLosses(id)).toBe(1);
  });

  it("a confirm that lost a race cannot overwrite the confirmed row's date or marks (content UPDATE guarded)", async () => {
    const id = await recordAttempt(db, aiDraft({ statementId: 1, correct: true, at: D(1), marksAvailable: 2, marksAwarded: 2 }));
    let arrived = 0;
    let release!: () => void;
    const barrier = new Promise<void>((r) => (release = r));
    const racy = {
      prepare: (q: string) => db.prepare(q),
      batch: async (s: D1PreparedStatement[]) => {
        if (arrived++ < 2) {
          if (arrived === 2) release();
          await barrier;
        }
        return db.batch(s);
      },
    } as unknown as D1Database;
    const [a, b] = await Promise.allSettled([
      confirmAttempt(racy, id),
      confirmAttempt(racy, id, { at: D(15), marksAwarded: 1, conditions: "open" }),
    ]);
    expect([a.status, b.status]).toEqual(["fulfilled", "rejected"]);
    const r = await db.prepare("SELECT date, marks_awarded, conditions FROM question_attempt WHERE id = ?").bind(id).first();
    expect(r).toEqual({ date: D(1), marks_awarded: 2, conditions: "closed_timed" });
  });

  it("the decay interval in the fold tracks the statement's OWN subject's papers, not the nearest paper overall", async () => {
    await db.batch([
      db.prepare("INSERT INTO spec_statement (id, subject, code, text, topic_path, assessed_on_paper_1) VALUES (10,'AAA','1','a','t',1),(11,'BBB','1','b','t',1)"),
      db.prepare("INSERT INTO exam_paper (subject, paper_code, date, duration_minutes, max_marks, verified) VALUES ('AAA','AAA/1','2027-04-01',60,50,1),('BBB','BBB/1','2027-12-01',60,50,1)"),
    ]);
    for (const sid of [10, 11]) {
      await recordAttempt(db, manual({ statementId: sid, correct: true, at: D(1) }));
      await recordAttempt(db, manual({ statementId: sid, correct: true, at: D(21) })); // 20 days later
    }
    // AAA: exam ~11 days out at the second attempt -> short interval -> decayed in between -> only `correct`.
    expect((await getMastery(db, 10)).state).toBe("correct");
    // BBB: exam far out -> long interval -> still fresh -> a timed pass 20 days on is `retained`.
    // Deriving the interval from every paper in the table would make BBB `correct` as well.
    expect((await getMastery(db, 11)).state).toBe("retained");
  });

  it("sciences resolve papers via paper2AssessesAll (Paper 2 assesses everything); J277 does not", async () => {
    await db.batch([
      db.prepare("INSERT INTO spec_statement (id, subject, code, text, topic_path, assessed_on_paper_1) VALUES (20,'4PH1','1','a','t',1),(21,'J277','1','b','t',1)"),
      // Contrived dates (Paper 2 sooner than Paper 1) so the two rules give different answers.
      db.prepare(
        `INSERT INTO exam_paper (subject, paper_code, date, duration_minutes, max_marks, verified) VALUES
         ('4PH1','4PH1/1P','2027-12-01',60,50,1),('4PH1','4PH1/2P','2027-04-01',60,50,1),
         ('J277','J277/01','2027-12-01',60,50,1),('J277','J277/02','2027-04-01',60,50,1)`,
      ),
    ]);
    for (const sid of [20, 21]) {
      await recordAttempt(db, manual({ statementId: sid, correct: true, at: D(1) }));
      await recordAttempt(db, manual({ statementId: sid, correct: true, at: D(21) }));
    }
    expect((await getMastery(db, 20)).state).toBe("correct"); // science: Paper 2 (near) also assesses it
    expect((await getMastery(db, 21)).state).toBe("retained"); // J277 Paper-1 statement: Paper 1 only (far)
  });

  it("paperNumberOf handles every seeded code shape", () => {
    expect(["J277/01", "J277/02", "4BI1/1B", "4PH1/2P", "0992/12", "0992/22", "1HI0/3"].map(paperNumberOf)).toEqual([1, 2, 1, 2, 1, 2, 3]);
  });

  it("recomputeMastery is idempotent over applied evidence: it does not un-decay a decayed row", async () => {
    await recordAttempt(db, manual({ statementId: 1, correct: true, at: D(1) }));
    await decayAll(db, new Date("2027-05-01T00:00:00.000Z"));
    expect(await masteryOf(1)).toBe("decayed");
    await recomputeMastery(db, [1]); // nothing unapplied: must be a no-op
    expect(await masteryOf(1)).toBe("decayed");
  });

  it("marking applied is scoped to the folded attempt: a pending draft on the same statement stays unapplied and applies on confirm", async () => {
    const draft = await recordAttempt(db, aiDraft({ statementId: 1, correct: true, at: D(5) }));
    await recordAttempt(db, manual({ statementId: 1, correct: true, at: D(1) }));
    const flags = await rawApplied();
    expect(flags.find((f) => f.a === draft)!.applied).toBe(0);
    await confirmAttempt(db, draft);
    expect((await getMastery(db, 1)).lastCorrectAt).toBe(D(5)); // silently applying nothing would leave D(1)
  });

  it("evidence folds in LOGGED order (id), not date order", async () => {
    await recordAttempt(db, manual({ statementId: 1, correct: false, at: D(10) })); // logged first
    await recordAttempt(db, manual({ statementId: 1, correct: true, at: D(3) })); // logged second, dated earlier
    await db.prepare("UPDATE attempt_statement SET applied = 0").run();
    await db.prepare("DELETE FROM mastery").run();
    await recomputeMastery(db, [1]);
    const row = await getMastery(db, 1);
    // id order: fail D10 then a late, voided pass -> correct with no timed anchor.
    // date order would end on the D10 failure: attempted.
    expect(row.state).toBe("correct");
    expect(row.lastFailureAt).toBe(D(10));
    expect(row.lastTimedCorrectAt).toBeNull();
  });
});

// ---- IMPORTANT (open finding 3): a future-dated attempt pins retention for ever ----
// The self-test shape accepted a client-supplied `at` with no future bound, in the same wave that
// added a 12-hour future guard to the capture route. A self-test dated +365 days was accepted, and
// a future `lastTimedCorrectAt` makes applyDecay compute a NEGATIVE elapsed - finite, and below
// any interval - so the row reads "fresh" for ever: `retained` that can never decay, with nothing
// surfacing it. The bound therefore lives in validate(), which every shape goes through.
describe("no attempt may be dated in the future (validate covers every shape)", () => {
  const future = (ms: number) => new Date(Date.now() + ms).toISOString();
  const WAY_AHEAD = future(365 * 86_400_000);

  it("refuses a manual attempt, an AI draft and a self-test alike", async () => {
    await expect(recordAttempt(db, manual({ statementId: 1, at: WAY_AHEAD }))).rejects.toThrow(ValidationError);
    await expect(recordAttempt(db, aiDraft({ statementId: 1, at: WAY_AHEAD }))).rejects.toThrow(/future/);
    await expect(recordSelfTest(db, { statementId: 1, correct: true, at: WAY_AHEAD })).rejects.toThrow(/future/);
    // and nothing was written by any of them
    const n = await db.prepare("SELECT COUNT(*) AS n FROM question_attempt").first<{ n: number }>();
    expect(n!.n).toBe(0);
    expect(await masteryOf(1)).toBe("unseen");
  });

  it("refuses an edit that moves a draft's date into the future, and the draft stays pending", async () => {
    const id = await recordAttempt(db, aiDraft({ statementId: 1, correct: true }));
    await expect(confirmAttempt(db, id, { at: WAY_AHEAD })).rejects.toThrow(/future/);
    expect((await listPending(db)).map((p) => p.id)).toEqual([id]);
    expect(await masteryOf(1)).toBe("unseen");
  });

  it("allows the slack a wrong clock needs, and refuses the day beyond it", async () => {
    // A phone clock a few hours off must not lose her work; next week's paper is not loggable.
    await expect(recordSelfTest(db, { statementId: 1, correct: true, at: future(FUTURE_SLACK_MS - 60_000) })).resolves.toBeGreaterThan(0);
    await expect(recordSelfTest(db, { statementId: 2, correct: true, at: future(FUTURE_SLACK_MS + 60 * 60_000) })).rejects.toThrow(/future/);
  });

  it("a future timed anchor would read fresh for ever: the reason the bound exists", () => {
    // Not a test of validate: a test of what validate is protecting. applyDecay on a future
    // anchor computes negative elapsed, which is finite and below any interval, so the row is
    // never surfaced for a re-check.
    const row: MasteryRow = {
      statementId: 1, state: "retained", lastCorrectAt: null,
      lastTimedCorrectAt: new Date(Date.now() + 365 * 86_400_000).toISOString(),
      lastAttemptAt: null, lastFailureAt: null, updatedAt: new Date().toISOString(),
    };
    expect(applyDecay(row, new Date(), 1).state).toBe("retained");
    expect(applyDecay(row, new Date(Date.now() + 300 * 86_400_000), 1).state).toBe("retained");
  });
});

describe("routes", () => {
  const call = (path: string, init?: RequestInit) =>
    (exports as unknown as { default: { fetch(r: Request): Promise<Response> } }).default.fetch(new Request(`http://x${path}`, init));
  const post = (path: string, body: unknown) => call(path, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

  it("POST /api/attempts forces origin manual even if the client says otherwise", async () => {
    for (const origin of ["ai_confirmed", "ai_pending"]) {
      const res = await post("/api/attempts", { ...manual({ statementId: 1 }), origin });
      expect(res.status).toBe(201);
    }
    const { results } = await db.prepare("SELECT DISTINCT origin FROM question_attempt").all<{ origin: string }>();
    expect(results).toEqual([{ origin: "manual" }]);
  });

  it("rejects date-only timestamps with 400", async () => {
    const res = await post("/api/attempts", { ...manual({ statementId: 1 }), at: "2027-03-01" });
    expect(res.status).toBe(400);
  });

  it("GET /api/pending lists drafts; confirm flips and applies; queue empties", async () => {
    const id = await recordAttempt(db, aiDraft({ statementId: 1, correct: true }));
    const pending = (await (await call("/api/pending")).json()) as { id: number }[];
    expect(pending.map((p) => p.id)).toEqual([id]);
    expect(await masteryOf(1)).toBe("unseen");
    const res = await post(`/api/pending/${id}/confirm`, {});
    expect(res.status).toBe(200);
    expect(await masteryOf(1)).toBe("correct");
    expect(await (await call("/api/pending")).json()).toEqual([]);
    expect((await post(`/api/pending/${id}/confirm`, {})).status).toBe(400);
  });

  it("refuses a future-dated attempt on every route path, self-test shape included", async () => {
    const at = new Date(Date.now() + 365 * 86_400_000).toISOString();
    // the self-test shape: no paper, just a statement and a claim - the path that had no bound
    const selfTest = await post("/api/attempts", { statementId: 1, correct: true, conditions: "closed_untimed", at });
    expect(selfTest.status).toBe(400);
    expect(((await selfTest.json()) as { error: string }).error).toMatch(/future/);
    // the full-attempt shape
    expect((await post("/api/attempts", { ...manual({ statementId: 1 }), at })).status).toBe(400);
    // and the confirm path, which revalidates the edits
    const id = await recordAttempt(db, aiDraft({ statementId: 1, correct: true }));
    expect((await post(`/api/pending/${id}/confirm`, { edits: { at } })).status).toBe(400);
    const written = await db.prepare("SELECT COUNT(*) AS n FROM question_attempt WHERE date > ?").bind(new Date().toISOString()).first<{ n: number }>();
    expect(written!.n).toBe(0);
  });
});
