import { describe, expect, it } from "vitest";
import type { MasteryState } from "../src/domain/mastery";
import {
  CLUSTER_MIN_COUNT,
  NEUTRAL_PROXIMITY,
  PROXIMITY_FLOOR,
  PROXIMITY_WEIGHT,
  STATE_WEIGHT,
  assessingPapers,
  daysToExamFor,
  buildQueue,
  isStillAssessed,
  scoreStatement,
  type PaperDate,
  type ScoredInput,
} from "../src/domain/scheduler";
import { DEFAULT_DAYS_TO_EXAM, MAX_INTERVAL_DAYS, intervalDays } from "../src/domain/spacing";

const now = new Date("2027-03-01T12:00:00.000Z");
const DAY = 86_400_000;
const daysAgo = (n: number): string => new Date(now.getTime() - n * DAY).toISOString();
const inDays = (n: number): Date => new Date(now.getTime() + n * DAY);

const P1: PaperDate = { paperNumber: 1, date: new Date("2027-05-10"), verified: true };
const P2: PaperDate = { paperNumber: 2, date: new Date("2027-06-18"), verified: true };
const SCIENCE = { paper2AssessesAll: true };
const J277 = { paper2AssessesAll: false };

let nextId = 1;
function stmt(over: Partial<ScoredInput> = {}): ScoredInput {
  return {
    statementId: nextId++,
    state: "unseen",
    lastCorrectAt: null,
    lastTimedCorrectAt: null,
    recentErrors: [],
    papers: [P1, P2],
    ...over,
  };
}
const manyUnseen = (n: number): ScoredInput[] => Array.from({ length: n }, () => stmt());
const decayedStatement = (over: Partial<ScoredInput> = {}): ScoredInput =>
  stmt({ state: "decayed", lastCorrectAt: daysAgo(40), lastTimedCorrectAt: daysAgo(40), ...over });
const oneBadlyDecayed = (): ScoredInput => BAD;
const BAD = decayedStatement({ statementId: 9999, lastCorrectAt: daysAgo(400), lastTimedCorrectAt: daysAgo(400) });
const coreStatement = (o: { assessedOnPaper1: boolean; subject: string }): ScoredInput =>
  stmt({ papers: assessingPapers({ assessedOnPaper1: o.assessedOnPaper1, ...SCIENCE }, [P1, P2]) });
const mixedInputs = (): ScoredInput[] => [
  ...manyUnseen(5),
  stmt({ state: "attempted" }),
  decayedStatement(),
  decayedStatement({ lastCorrectAt: daysAgo(1) }),
  decayedStatement({ recentErrors: ["sig_figs", "sig_figs", "sig_figs"] }),
  stmt({ state: "correct", lastCorrectAt: daysAgo(60) }),
  stmt({ state: "retained", lastCorrectAt: daysAgo(60), lastTimedCorrectAt: daysAgo(60) }),
];

describe("brief cases", () => {
  it("contracts the spacing interval as the exam approaches", () => {
    expect(intervalDays(180)).toBeGreaterThan(intervalDays(100));
    expect(intervalDays(100)).toBeGreaterThan(intervalDays(40));
    expect(intervalDays(40)).toBeLessThanOrEqual(10);
  });

  it("weights unseen heavily but does not let it starve decayed work", () => {
    const q = buildQueue([...manyUnseen(400), oneBadlyDecayed()], 120, now);
    expect(q.map((i) => i.statementId)).toContain(oneBadlyDecayed().statementId);
  });

  it("respects the daily capacity in minutes", () => {
    const q = buildQueue(manyUnseen(400), 120, now);
    expect(q.length).toBeGreaterThan(0);
    expect(q.reduce((t, i) => t + i.estimatedMinutes, 0)).toBeLessThanOrEqual(120);
  });

  it("keeps core content warm after its Paper 1 because Paper 2 assesses everything", () => {
    const afterPaper1 = new Date("2027-05-12");
    const q = buildQueue([coreStatement({ assessedOnPaper1: true, subject: "4BI1" })], 120, afterPaper1);
    expect(q).toHaveLength(1);
  });

  it("boosts a statement whose recent failures share an error category", () => {
    const plain = scoreStatement(decayedStatement({ recentErrors: [] }), now);
    const clustered = scoreStatement(decayedStatement({ recentErrors: ["sig_figs", "sig_figs", "sig_figs"] }), now);
    expect(clustered).toBeGreaterThan(plain);
  });

  it("frames a clustered item as a drill on the error, not the topic", () => {
    const q = buildQueue([decayedStatement({ recentErrors: ["sig_figs", "sig_figs", "sig_figs"] })], 120, now);
    expect(q[0].action).toBe("drill");
    expect(q[0].reason).toMatch(/sig/i);
  });

  it("gives every queue item an action and a reason", () => {
    for (const item of buildQueue(mixedInputs(), 120, now)) {
      expect(item.action).toBeTruthy();
      expect(item.reason).toBeTruthy();
    }
  });
});

describe("intervalDays", () => {
  it("lands in the brief's bands", () => {
    expect(intervalDays(180)).toBeGreaterThanOrEqual(21);
    expect(intervalDays(180)).toBeLessThanOrEqual(35);
    expect(intervalDays(100)).toBeGreaterThanOrEqual(14);
    expect(intervalDays(100)).toBeLessThanOrEqual(21);
    expect(intervalDays(40)).toBeGreaterThanOrEqual(6);
  });
  it("is monotonic, capped far out, tight at or past the exam", () => {
    let prev = 0;
    for (let d = 0; d <= 400; d += 5) {
      const v = intervalDays(d);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
    expect(intervalDays(2000)).toBeLessThanOrEqual(MAX_INTERVAL_DAYS);
    expect(intervalDays(-10)).toBe(intervalDays(0));
    expect(intervalDays(0)).toBeGreaterThan(0);
  });
  it("rejects NaN", () => {
    expect(() => intervalDays(Number.NaN)).toThrow(RangeError);
  });
});

describe("weighting, not lexicographic order", () => {
  it("a badly decayed statement outscores an unseen one, a mildly decayed one does not", () => {
    const unseen = scoreStatement(stmt(), now);
    expect(scoreStatement(BAD, now)).toBeGreaterThan(unseen);
    expect(scoreStatement(decayedStatement({ lastCorrectAt: daysAgo(15), lastTimedCorrectAt: daysAgo(15) }), now)).toBeLessThan(unseen);
    expect(STATE_WEIGHT.unseen).toBeGreaterThan(STATE_WEIGHT.decayed);
  });

  it("revisit share: mildly decayed work is queued even behind 400 unseen statements", () => {
    // Each of these scores BELOW every unseen statement, so only the reserved revisit
    // share can get them in. Removing the share must fail this test.
    const mild = [1, 2, 3].map((i) =>
      decayedStatement({ statementId: 5000 + i, lastCorrectAt: daysAgo(15), lastTimedCorrectAt: daysAgo(15) }),
    );
    for (const m of mild) expect(scoreStatement(m, now)).toBeLessThan(scoreStatement(stmt(), now));
    const ids = buildQueue([...manyUnseen(400), ...mild], 120, now).map((i) => i.statementId);
    for (const m of mild) expect(ids).toContain(m.statementId);
  });

  it("gives the reserved share back to unseen work when nothing else is waiting", () => {
    const q = buildQueue(manyUnseen(400), 120, now);
    expect(q.reduce((t, i) => t + i.estimatedMinutes, 0)).toBe(120);
  });

  it("respects capacity on a mixed queue, skips what does not fit, and handles nonsense capacity", () => {
    const q = buildQueue(mixedInputs(), 30, now);
    expect(q.reduce((t, i) => t + i.estimatedMinutes, 0)).toBeLessThanOrEqual(30);
    expect(q.length).toBeGreaterThan(1);
    expect(buildQueue(mixedInputs(), 0, now)).toEqual([]);
    expect(buildQueue(mixedInputs(), Number.NaN, now)).toEqual([]);
    expect(buildQueue(mixedInputs(), 3, now)).toEqual([]);
  });

  it("is deterministic on ties", () => {
    const ids = manyUnseen(10);
    expect(buildQueue(ids, 45, now).map((i) => i.statementId)).toEqual(buildQueue([...ids].reverse(), 45, now).map((i) => i.statementId));
  });
});

describe("eligibility of correct / retained", () => {
  it("leaves fresh correct and retained statements out, includes them once due", () => {
    const freshC = stmt({ state: "correct", lastCorrectAt: daysAgo(1) });
    const freshR = stmt({ state: "retained", lastCorrectAt: daysAgo(1), lastTimedCorrectAt: daysAgo(1) });
    const dueR = stmt({ state: "retained", lastCorrectAt: daysAgo(1), lastTimedCorrectAt: daysAgo(60) });
    const ids = buildQueue([freshC, freshR, dueR], 120, now).map((i) => i.statementId);
    expect(ids).toEqual([dueR.statementId]);
  });
});

describe("paper shapes: sciences vs J277", () => {
  it("assessingPapers resolves both shapes", () => {
    expect(assessingPapers({ assessedOnPaper1: true, ...SCIENCE }, [P1, P2])).toEqual([P1, P2]);
    expect(assessingPapers({ assessedOnPaper1: false, ...SCIENCE }, [P1, P2])).toEqual([P2]);
    expect(assessingPapers({ assessedOnPaper1: true, ...J277 }, [P1, P2])).toEqual([P1]);
    expect(assessingPapers({ assessedOnPaper1: false, ...J277 }, [P1, P2])).toEqual([P2]);
  });

  const afterP1 = new Date("2027-05-12");
  it("science core and Paper-2-only both stay queued after Paper 1", () => {
    const core = stmt({ papers: assessingPapers({ assessedOnPaper1: true, ...SCIENCE }, [P1, P2]) });
    const p2only = stmt({ papers: assessingPapers({ assessedOnPaper1: false, ...SCIENCE }, [P1, P2]) });
    expect(buildQueue([core, p2only], 120, afterP1)).toHaveLength(2);
  });

  it("J277 Paper 1 content is finished once Paper 1 is verifiably sat; its Paper 2 content is not", () => {
    const j1 = stmt({ papers: assessingPapers({ assessedOnPaper1: true, ...J277 }, [P1, P2]) });
    const j2 = stmt({ papers: assessingPapers({ assessedOnPaper1: false, ...J277 }, [P1, P2]) });
    expect(isStillAssessed(j1, afterP1)).toBe(false);
    expect(buildQueue([j1, j2], 120, afterP1).map((i) => i.statementId)).toEqual([j2.statementId]);
  });

  it("before Paper 1, Paper-2-only material is deferred behind core of the same state", () => {
    const core = stmt({ papers: assessingPapers({ assessedOnPaper1: true, ...SCIENCE }, [P1, P2]) });
    const p2only = stmt({ papers: assessingPapers({ assessedOnPaper1: false, ...SCIENCE }, [P1, P2]) });
    const early = new Date("2027-03-20");
    expect(scoreStatement(core, early)).toBeGreaterThan(scoreStatement(p2only, early));
  });

  it("proximity floor: a paper far in the future still adds the floor, not zero", () => {
    const far = stmt({ papers: [{ paperNumber: 2, date: inDays(900), verified: true }] });
    expect(scoreStatement(far, now)).toBeGreaterThan(STATE_WEIGHT.unseen); // fails if the floor is zero
    expect(scoreStatement(far, now)).toBeCloseTo(STATE_WEIGHT.unseen + PROXIMITY_FLOOR * PROXIMITY_WEIGHT, 10);
  });

  it("does not silently break when a subject has no usable papers (e.g. History placeholders)", () => {
    const s = stmt({ papers: [] });
    expect(isStillAssessed(s, now)).toBe(true);
    expect(buildQueue([s], 120, now)).toHaveLength(1);
    expect(buildQueue([s], 120, now)[0].datesUnverified).toBeUndefined();
  });
});

describe("unverified exam dates are never treated as fact", () => {
  const soon = (verified: boolean) => stmt({ papers: [{ paperNumber: 1, date: inDays(10), verified }] });
  const far = (verified: boolean) => stmt({ papers: [{ paperNumber: 1, date: inDays(170), verified }] });

  it("an unverified near date boosts less than a verified one; an unverified far date penalises less", () => {
    expect(scoreStatement(soon(true), now)).toBeGreaterThan(scoreStatement(soon(false), now));
    expect(scoreStatement(far(true), now)).toBeLessThan(scoreStatement(far(false), now));
  });

  it("an unverified date is pulled toward neutral from both sides", () => {
    const spread = (v: boolean) => scoreStatement(soon(v), now) - scoreStatement(far(v), now);
    expect(spread(false)).toBeGreaterThan(0);
    expect(spread(false)).toBeLessThan(spread(true) / 2);
  });

  it("an unverified date that looks past does NOT retire content; a verified past date does", () => {
    const unv = stmt({ papers: [{ paperNumber: 1, date: inDays(-5), verified: false }] });
    const ver = stmt({ papers: [{ paperNumber: 1, date: inDays(-5), verified: true }] });
    expect(buildQueue([unv, ver], 120, now).map((i) => i.statementId)).toEqual([unv.statementId]);
  });

  it("flags items whose proximity rested only on unverified dates, and not others", () => {
    const [u] = buildQueue([soon(false)], 120, now);
    const [v] = buildQueue([soon(true)], 120, now);
    expect(u.datesUnverified).toBe(true);
    expect(v.datesUnverified).toBeUndefined();
    const mixed = stmt({ papers: [{ paperNumber: 1, date: inDays(10), verified: false }, { paperNumber: 2, date: inDays(50), verified: true }] });
    expect(buildQueue([mixed], 120, now)[0].datesUnverified).toBeUndefined();
  });

  it("an unverified date does not set the spacing interval", () => {
    // Retained 8 days ago. Verified exam in 10 days: interval ~3 days, so it is due.
    // Unverified exam in 10 days: interval falls back to the default horizon (~20 days),
    // so 8 days is not yet due. Same data, only `verified` differs.
    const mk = (verified: boolean) =>
      stmt({ state: "retained", lastTimedCorrectAt: daysAgo(8), lastCorrectAt: daysAgo(8), papers: [{ paperNumber: 1, date: inDays(10), verified }] });
    expect(buildQueue([mk(true)], 120, now)).toHaveLength(1);
    expect(buildQueue([mk(false)], 120, now)).toHaveLength(0);
    expect(DEFAULT_DAYS_TO_EXAM).toBeGreaterThan(40);
  });
});

describe("an unverified date that looks past drives nothing", () => {
  const past = (): PaperDate[] => [{ paperNumber: 1, date: inDays(-5), verified: false }];

  it("scores as neutral proximity, not zero", () => {
    const withPast = scoreStatement(stmt({ papers: past() }), now);
    const noPapers = scoreStatement(stmt({ papers: [] }), now);
    expect(withPast).toBeCloseTo(STATE_WEIGHT.unseen + NEUTRAL_PROXIMITY * PROXIMITY_WEIGHT, 10);
    expect(withPast).toBe(noPapers);
  });

  it("does not set the interval: a retained row 8 days old is not due", () => {
    const row = stmt({ state: "retained", lastCorrectAt: daysAgo(8), lastTimedCorrectAt: daysAgo(8), papers: past() });
    expect(buildQueue([row], 120, now)).toHaveLength(0); // default interval ~21d; a date-driven ~2d would make it due
  });

  it("daysToExamFor ignores unverified and past dates", () => {
    expect(daysToExamFor(past(), now)).toBe(DEFAULT_DAYS_TO_EXAM);
    expect(daysToExamFor([{ paperNumber: 1, date: inDays(10), verified: false }], now)).toBe(DEFAULT_DAYS_TO_EXAM);
    expect(daysToExamFor([{ paperNumber: 1, date: inDays(-5), verified: true }], now)).toBe(DEFAULT_DAYS_TO_EXAM);
    expect(daysToExamFor([P2, { paperNumber: 1, date: inDays(10), verified: true }], now)).toBeCloseTo(10, 6);
  });
});

describe("decayed wording: never says she forgot", () => {
  it("recent untimed practice on a decayed row asks for a timed check", () => {
    const s = decayedStatement({ lastCorrectAt: daysAgo(1), lastTimedCorrectAt: daysAgo(60) });
    const [item] = buildQueue([s], 120, now);
    expect(item.reason).toMatch(/timed check/i);
    expect(item.action).toBe("paper");
  });

  it("long-stale decayed row asks for a refresh", () => {
    const [item] = buildQueue([BAD], 120, now);
    expect(item.reason).toMatch(/refresh/i);
    expect(item.action).toBe("retrieve");
  });

  it("no reason for any state or timestamp shape claims forgetting", () => {
    const states: MasteryState[] = ["unseen", "attempted", "correct", "retained", "decayed"];
    const anchors = [null, "garbage", daysAgo(1), daysAgo(90)];
    const inputs: ScoredInput[] = [];
    for (const state of states)
      for (const a of anchors)
        for (const e of [[], ["x", "x", "x"]])
          inputs.push(stmt({ state, lastCorrectAt: a, lastTimedCorrectAt: a, recentErrors: e }));
    const q = buildQueue(inputs, 100_000, now);
    expect(q.length).toBeGreaterThan(20);
    for (const item of q) expect(item.reason).not.toMatch(/forg(o|e)t|lost|lapsed/i);
  });
});

describe("error clusters", () => {
  it("needs CLUSTER_MIN_COUNT of the SAME category", () => {
    expect(CLUSTER_MIN_COUNT).toBe(3);
    const two = decayedStatement({ recentErrors: ["a", "a"] });
    const mixed = decayedStatement({ recentErrors: ["a", "b", "c"] });
    const plain = scoreStatement(decayedStatement(), now);
    expect(scoreStatement(two, now)).toBe(plain);
    expect(scoreStatement(mixed, now)).toBe(plain);
    expect(buildQueue([two], 120, now)[0].action).not.toBe("drill");
  });

  it("a cluster drill names the humanised category", () => {
    const [i] = buildQueue([stmt({ state: "attempted", recentErrors: ["unit_conversion", "unit_conversion", "unit_conversion"] })], 120, now);
    expect(i.action).toBe("drill");
    expect(i.reason).toMatch(/unit conversion/);
  });
});

// ---- CRITICAL 1 (final review): a queue that is byte-identical two days running reads as broken ----
describe("tie rotation (spec 7.3a)", () => {
  // 10 unseen statements, identical in every scoring input, and a 45-minute budget: only three
  // of them fit, so WHICH three is decided purely by the tie-break.
  const tied = (): ScoredInput[] => Array.from({ length: 10 }, (_, i) => stmt({ statementId: 100 + i }));
  const idsOn = (day: Date, inputs = tied()) => buildQueue(inputs, 45, day).map((i) => i.statementId);

  it("serves a different set of tied statements on consecutive days", () => {
    const d0 = idsOn(now);
    const d1 = idsOn(new Date(now.getTime() + DAY));
    const d2 = idsOn(new Date(now.getTime() + 2 * DAY));
    expect(d0).toHaveLength(3);
    // Not byte-identical two days running, and not a three-day loop either.
    expect(d1).not.toEqual(d0);
    expect(d2).not.toEqual(d0);
    expect(d2).not.toEqual(d1);
  });

  it("rotates over a fortnight without parking any statement permanently", () => {
    const seen = new Set<number>();
    for (let d = 0; d < 14; d++) for (const id of idsOn(new Date(now.getTime() + d * DAY))) seen.add(id);
    expect(seen.size).toBe(10);
  });

  it("is stable WITHIN a day: the same request twice gives the same queue", () => {
    const morning = new Date("2027-03-01T07:00:00.000Z");
    const evening = new Date("2027-03-01T22:30:00.000Z");
    expect(idsOn(evening)).toEqual(idsOn(morning));
  });

  it("rotates ties only: a higher score still outranks everything", () => {
    for (let d = 0; d < 14; d++) {
      const day = new Date(now.getTime() + d * DAY);
      const q = buildQueue([...tied(), BAD], 45, day);
      expect(q[0].statementId).toBe(BAD.statementId);
    }
  });
});
