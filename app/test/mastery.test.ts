import { describe, expect, it } from "vitest";
import {
  applyDecay,
  nextState,
  type Attempt,
  type Conditions,
  type MasteryRow,
  type MasteryState,
} from "../src/domain/mastery";

const now = new Date("2027-03-01T12:00:00.000Z");
const DAY = 86_400_000;
const daysAgo = (n: number): string => new Date(now.getTime() - n * DAY).toISOString();

function row(state: MasteryState, over: Partial<MasteryRow> = {}): MasteryRow {
  return {
    statementId: 1,
    state,
    lastCorrectAt: null,
    lastTimedCorrectAt: null,
    lastAttemptAt: null,
    lastFailureAt: null,
    updatedAt: daysAgo(100),
    ...over,
  };
}

function att(over: Partial<Attempt> & { conditions: Conditions; correct: boolean }): Attempt {
  return { at: now, ...over };
}

describe("nextState: brief cases", () => {
  it("promotes to correct on a closed_untimed correct attempt", () => {
    expect(nextState(row("unseen"), att({ conditions: "closed_untimed", correct: true }), 7).state)
      .toBe("correct");
  });

  it("NEVER promotes to retained from closed_untimed, however many times", () => {
    // Real timed anchor 30 days old and attempt times advancing a week apiece: the
    // gap is genuinely satisfied every time, so only the condition can block promotion.
    let r = row("correct", { lastCorrectAt: daysAgo(30), lastTimedCorrectAt: daysAgo(30) });
    for (let i = 0; i < 5; i++) {
      r = nextState(r, att({ conditions: "closed_untimed", correct: true, at: new Date(now.getTime() + i * 7 * DAY) }), 7);
      expect(r.state).toBe("correct");
    }
  });

  it("promotes to retained on a second closed_timed correct after the gap", () => {
    const r = row("correct", { lastTimedCorrectAt: daysAgo(10) });
    expect(nextState(r, att({ conditions: "closed_timed", correct: true }), 7).state).toBe("retained");
  });

  it("does not promote to retained inside the gap", () => {
    const r = row("correct", { lastTimedCorrectAt: daysAgo(2) });
    expect(nextState(r, att({ conditions: "closed_timed", correct: true }), 7).state).toBe("correct");
  });

  it("demotes retained to attempted on a failed closed-book attempt", () => {
    expect(nextState(row("retained"), att({ conditions: "closed_timed", correct: false }), 7).state)
      .toBe("attempted");
  });

  it("open-book attempts never change state", () => {
    const r = row("attempted");
    expect(nextState(r, att({ conditions: "open", correct: true }), 7)).toEqual(r);
    expect(nextState(r, att({ conditions: "open", correct: true }), 7)).toBe(r);
  });
});

describe("applyDecay: brief case", () => {
  it("decay leaves unseen alone and moves correct to decayed", () => {
    expect(applyDecay(row("unseen"), now, 14).state).toBe("unseen");
    expect(applyDecay(row("correct", { lastCorrectAt: daysAgo(30) }), now, 14).state).toBe("decayed");
  });
});

// ---- Added beyond the brief: everything the two-tier rule implies. ----

const ALL_STATES: MasteryState[] = ["unseen", "attempted", "correct", "retained", "decayed"];

describe("nextState: timed and open change nothing, in any state, right or wrong", () => {
  for (const conditions of ["timed", "open"] as const) {
    for (const state of ALL_STATES) {
      for (const correct of [true, false]) {
        it(`${conditions} ${correct ? "correct" : "wrong"} on ${state} returns the row untouched`, () => {
          const r = row(state, { lastCorrectAt: daysAgo(20), lastTimedCorrectAt: daysAgo(20) });
          expect(nextState(r, att({ conditions, correct }), 7)).toBe(r);
        });
      }
    }
  }

  it("a timed-but-open-book correct cannot promote correct to retained even after the gap", () => {
    const r = row("correct", { lastCorrectAt: daysAgo(30), lastTimedCorrectAt: daysAgo(30) });
    expect(nextState(r, att({ conditions: "timed", correct: true }), 7).state).toBe("correct");
  });

  it("a wrong open or timed attempt does not demote retained", () => {
    for (const conditions of ["timed", "open"] as const) {
      expect(nextState(row("retained"), att({ conditions, correct: false }), 7).state).toBe("retained");
    }
  });

  it("an unrecognised conditions value is treated as changing nothing", () => {
    const r = row("correct", { lastTimedCorrectAt: daysAgo(30) });
    const bad = att({ conditions: "closed_timed", correct: true }) as { conditions: string };
    bad.conditions = "closed-timed";
    expect(nextState(r, bad as Attempt, 7)).toBe(r);
  });
});

describe("nextState: reaching correct", () => {
  it("closed_timed correct also reaches correct from unseen, attempted and decayed", () => {
    for (const s of ["unseen", "attempted", "decayed"] as const) {
      expect(nextState(row(s), att({ conditions: "closed_timed", correct: true }), 7).state).toBe("correct");
    }
  });

  it("a wrong closed attempt on unseen moves it to attempted", () => {
    for (const conditions of ["closed_timed", "closed_untimed"] as const) {
      expect(nextState(row("unseen"), att({ conditions, correct: false }), 7).state).toBe("attempted");
    }
  });

  it("untimed correct from attempted, decayed reaches correct but records no timed evidence", () => {
    for (const s of ["attempted", "decayed"] as const) {
      const out = nextState(row(s), att({ conditions: "closed_untimed", correct: true }), 7);
      expect(out.state).toBe("correct");
      expect(out.lastCorrectAt).toBe(now.toISOString());
      expect(out.lastTimedCorrectAt).toBeNull();
    }
  });

  it("first timed correct records the timed anchor and the correct timestamp", () => {
    const out = nextState(row("unseen"), att({ conditions: "closed_timed", correct: true }), 7);
    expect(out.lastCorrectAt).toBe(now.toISOString());
    expect(out.lastTimedCorrectAt).toBe(now.toISOString());
    expect(out.updatedAt).toBe(now.toISOString());
  });
});

describe("nextState: the retained gate", () => {
  const timed = att({ conditions: "closed_timed", correct: true });

  it("promotes at exactly the gap (>= N days, per spec) and not a moment before", () => {
    expect(nextState(row("correct", { lastTimedCorrectAt: daysAgo(7) }), timed, 7).state).toBe("retained");
    const justInside = new Date(now.getTime() - 7 * DAY + 1).toISOString();
    expect(nextState(row("correct", { lastTimedCorrectAt: justInside }), timed, 7).state).toBe("correct");
  });

  it("a correct row with NO timed evidence cannot be retained by one timed attempt", () => {
    // reached correct via untimed work only
    const r = row("correct", { lastCorrectAt: daysAgo(30), lastTimedCorrectAt: null });
    const out = nextState(r, timed, 7);
    expect(out.state).toBe("correct");
    expect(out.lastTimedCorrectAt).toBe(now.toISOString());
  });

  it("untimed correct work does not satisfy the gap: only timed evidence counts", () => {
    // lastCorrectAt is old (would satisfy a gap) but lastTimedCorrectAt is recent
    const r = row("correct", { lastCorrectAt: daysAgo(30), lastTimedCorrectAt: daysAgo(1) });
    expect(nextState(r, timed, 7).state).toBe("correct");
  });

  it("only a CORRECT timed attempt can promote: a wrong one after the gap does not", () => {
    const r = row("correct", { lastTimedCorrectAt: daysAgo(10) });
    expect(nextState(r, att({ conditions: "closed_timed", correct: false }), 7).state).not.toBe("retained");
  });

  it("only from correct: attempted/unseen/decayed with an old timed anchor go to correct, not retained", () => {
    for (const s of ["unseen", "attempted", "decayed"] as const) {
      const out = nextState(row(s, { lastTimedCorrectAt: daysAgo(60) }), timed, 7);
      expect(out.state).toBe("correct");
      // stale anchor is replaced, so retention needs a fresh gap
      expect(out.lastTimedCorrectAt).toBe(now.toISOString());
    }
  });

  it("timed correct inside the gap keeps the ORIGINAL anchor, so frequent practice still reaches retained", () => {
    const t0 = new Date(now.getTime() - 10 * DAY);
    let r = nextState(row("attempted"), att({ conditions: "closed_timed", correct: true, at: t0 }), 7);
    expect(r.state).toBe("correct");
    r = nextState(r, att({ conditions: "closed_timed", correct: true, at: new Date(t0.getTime() + 3 * DAY) }), 7);
    expect(r.state).toBe("correct");
    expect(r.lastTimedCorrectAt).toBe(t0.toISOString());
    r = nextState(r, att({ conditions: "closed_timed", correct: true, at: new Date(t0.getTime() + 7 * DAY) }), 7);
    expect(r.state).toBe("retained");
  });

  it("an attempt dated before the anchor (late-logged paper) cannot promote", () => {
    const r = row("correct", { lastTimedCorrectAt: daysAgo(1), lastAttemptAt: daysAgo(1) });
    const out = nextState(r, att({ conditions: "closed_timed", correct: true, at: new Date(now.getTime() - 20 * DAY) }), 7);
    expect(out.state).toBe("correct");
    expect(out.lastTimedCorrectAt).toBe(daysAgo(1));
  });

  it("a garbage anchor timestamp cannot promote (fails closed)", () => {
    const r = row("correct", { lastTimedCorrectAt: "not-a-date" });
    const out = nextState(r, timed, 7);
    expect(out.state).toBe("correct");
    expect(out.lastTimedCorrectAt).toBe(now.toISOString());
  });

  it("a longer gap is honoured", () => {
    const r = row("correct", { lastTimedCorrectAt: daysAgo(10) });
    expect(nextState(r, timed, 14).state).toBe("correct");
    expect(nextState(r, timed, 10).state).toBe("retained");
  });

  it("rejects a non-positive or non-finite gap rather than promoting immediately", () => {
    const r = row("correct", { lastTimedCorrectAt: daysAgo(0) });
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => nextState(r, timed, bad)).toThrow(RangeError);
    }
  });
});

describe("nextState: retained is sticky only against passes", () => {
  it("retained stays retained on timed and untimed correct", () => {
    const r = row("retained", { lastCorrectAt: daysAgo(10), lastTimedCorrectAt: daysAgo(10) });
    expect(nextState(r, att({ conditions: "closed_timed", correct: true }), 7).state).toBe("retained");
    expect(nextState(r, att({ conditions: "closed_untimed", correct: true }), 7).state).toBe("retained");
  });

  it("untimed correct on retained does not refresh the timed anchor", () => {
    const r = row("retained", { lastTimedCorrectAt: daysAgo(10) });
    expect(nextState(r, att({ conditions: "closed_untimed", correct: true }), 7).lastTimedCorrectAt)
      .toBe(daysAgo(10));
  });

  it("timed correct on retained refreshes the timed anchor", () => {
    const r = row("retained", { lastTimedCorrectAt: daysAgo(10) });
    expect(nextState(r, att({ conditions: "closed_timed", correct: true }), 7).lastTimedCorrectAt)
      .toBe(now.toISOString());
  });

  it("a wrong closed_untimed attempt also demotes retained to attempted", () => {
    expect(nextState(row("retained"), att({ conditions: "closed_untimed", correct: false }), 7).state)
      .toBe("attempted");
  });
});

describe("nextState: a failure invalidates earlier timed evidence", () => {
  it("retained -> fail -> untimed pass -> timed pass cannot return to retained off pre-failure evidence", () => {
    let r = row("retained", { lastCorrectAt: daysAgo(40), lastTimedCorrectAt: daysAgo(40) });
    r = nextState(r, att({ conditions: "closed_untimed", correct: false, at: new Date(now.getTime() - 3 * DAY) }), 7);
    expect(r.state).toBe("attempted");
    r = nextState(r, att({ conditions: "closed_untimed", correct: true, at: new Date(now.getTime() - 2 * DAY) }), 7);
    expect(r.state).toBe("correct");
    r = nextState(r, att({ conditions: "closed_timed", correct: true }), 7);
    expect(r.state).toBe("correct");
  });

  it("a wrong closed attempt on correct demotes to attempted and clears the timed anchor", () => {
    const r = row("correct", { lastCorrectAt: daysAgo(5), lastTimedCorrectAt: daysAgo(20) });
    const out = nextState(r, att({ conditions: "closed_timed", correct: false }), 7);
    expect(out.state).toBe("attempted");
    expect(out.lastTimedCorrectAt).toBeNull();
  });

  it("a wrong closed attempt on decayed stays decayed and clears the timed anchor", () => {
    const out = nextState(row("decayed", { lastTimedCorrectAt: daysAgo(50) }), att({ conditions: "closed_untimed", correct: false }), 7);
    expect(out.state).toBe("decayed");
    expect(out.lastTimedCorrectAt).toBeNull();
  });

  it("a wrong closed attempt on attempted stays attempted", () => {
    expect(nextState(row("attempted"), att({ conditions: "closed_timed", correct: false }), 7).state)
      .toBe("attempted");
  });
});

describe("nextState: expired or pre-failure timed evidence cannot be laundered", () => {
  const D = (n: number) => new Date(now.getTime() + n * DAY);
  const timedAt = (n: number) => att({ conditions: "closed_timed", correct: true, at: D(n) });
  const untimedAt = (n: number) => att({ conditions: "closed_untimed", correct: true, at: D(n) });

  it("timed pass, 60-day decay, untimed pass, timed pass a day later: NOT retained", () => {
    let r = nextState(row("unseen"), timedAt(0), 7);
    expect(r.state).toBe("correct");
    r = applyDecay(r, D(60), 14);
    expect(r.state).toBe("decayed");
    r = nextState(r, untimedAt(100), 7);
    expect(r.state).toBe("correct");
    expect(r.lastTimedCorrectAt).toBeNull();
    r = nextState(r, timedAt(101), 7);
    expect(r.state).toBe("correct");
  });

  it("untimed pass from attempted/unseen/decayed discards a stale anchor; from correct keeps it", () => {
    for (const s of ["unseen", "attempted", "decayed"] as const) {
      expect(nextState(row(s, { lastTimedCorrectAt: daysAgo(60) }), untimedAt(0), 7).lastTimedCorrectAt).toBeNull();
    }
    expect(nextState(row("correct", { lastTimedCorrectAt: daysAgo(60) }), untimedAt(0), 7).lastTimedCorrectAt)
      .toBe(daysAgo(60));
  });

  it("a late-logged pass cannot restore a pre-failure anchor", () => {
    let r = nextState(row("unseen"), timedAt(0), 7); // anchor day 0
    r = nextState(r, att({ conditions: "closed_timed", correct: false, at: D(2) }), 7); // fail, anchor nulled
    r = nextState(r, untimedAt(3), 7); // correct, no anchor
    r = nextState(r, timedAt(1), 7); // late log of a day-1 timed pass (day 4 in real time)
    expect(r.lastTimedCorrectAt).toBeNull();
    r = nextState(r, timedAt(8), 7); // one post-failure timed pass
    expect(r.state).toBe("correct");
    expect(r.lastTimedCorrectAt).toBe(D(8).toISOString());
  });

  it("a timed pass dated at exactly lastAttemptAt is concurrent, not late", () => {
    const r = row("attempted", { lastAttemptAt: now.toISOString() });
    const out = nextState(r, timedAt(0), 7);
    expect(out.state).toBe("correct");
    expect(out.lastTimedCorrectAt).toBe(now.toISOString());
  });

  // NOTE: this case documents the all-correct batch, but on its own it does NOT pin
  // `attempt.at < lastAttemptAt` against `<=`: after the first iteration the row is
  // already `correct`, so the untimed branch would keep the anchor anyway. The mixed
  // batch in "one instant, one paper" below is the case that fails under `<=`.
  it("a whole paper: three timed correct attempts sharing one timestamp ALL establish timed evidence", () => {
    let r = row("unseen");
    for (let i = 0; i < 3; i++) {
      r = nextState(r, timedAt(0), 7);
      expect(r.state).toBe("correct");
      expect(r.lastTimedCorrectAt).toBe(D(0).toISOString());
      expect(r.lastAttemptAt).toBe(D(0).toISOString());
    }
    // a second timed pass a gap later still promotes
    expect(nextState(r, timedAt(7), 7).state).toBe("retained");
  });

  it("a batch sharing a timestamp with a preceding failure does not launder the earlier evidence", () => {
    let r = nextState(row("unseen"), timedAt(0), 7);
    r = nextState(r, att({ conditions: "closed_timed", correct: false, at: D(5) }), 7);
    r = nextState(r, timedAt(3), 7); // strictly before the failure: late
    expect(r.lastTimedCorrectAt).toBeNull();
  });

  it("a late-logged timed pass cannot promote correct to retained", () => {
    const r = row("correct", { lastTimedCorrectAt: daysAgo(30), lastAttemptAt: daysAgo(1) });
    expect(nextState(r, att({ conditions: "closed_timed", correct: true, at: new Date(now.getTime() - 2 * DAY) }), 7).state)
      .toBe("correct");
  });
});

describe("lastAttemptAt versus decay (paper sat before a decay run, uploaded after)", () => {
  const D = (n: number) => new Date(now.getTime() + n * DAY);

  it("REGRESSION: a timed correct dated before a decay run but after the last real attempt DOES establish timed evidence", () => {
    // Day 0 timed pass; Saturday (day 20) she sits a timed paper; Sunday (day 21) decay runs
    // and stamps updatedAt; Monday (day 22) she uploads the Saturday paper.
    let r = nextState(row("unseen"), att({ conditions: "closed_timed", correct: true, at: D(0) }), 7);
    r = nextState(r, att({ conditions: "closed_untimed", correct: false, at: D(1) }), 7);
    r = nextState(r, att({ conditions: "closed_untimed", correct: true, at: D(2) }), 7);
    const decayed = applyDecay(r, D(21), 14);
    expect(decayed.state).toBe("decayed");
    expect(decayed.updatedAt).toBe(D(21).toISOString());
    const out = nextState(decayed, att({ conditions: "closed_timed", correct: true, at: D(20) }), 7);
    expect(out.state).toBe("correct");
    expect(out.lastTimedCorrectAt).toBe(D(20).toISOString());
    // ...and a second timed pass a gap later promotes.
    expect(nextState(out, att({ conditions: "closed_timed", correct: true, at: D(27) }), 7).state).toBe("retained");
  });

  it("a timed correct dated before the last recorded FAILURE still establishes none", () => {
    let r = nextState(row("unseen"), att({ conditions: "closed_timed", correct: true, at: D(0) }), 7);
    r = nextState(r, att({ conditions: "closed_timed", correct: false, at: D(5) }), 7);
    expect(r.lastAttemptAt).toBe(D(5).toISOString());
    r = nextState(r, att({ conditions: "closed_untimed", correct: true, at: D(6) }), 7);
    r = applyDecay(r, D(30), 60); // decay run in between must not matter
    r = nextState(r, att({ conditions: "closed_timed", correct: true, at: D(3) }), 7);
    expect(r.lastTimedCorrectAt).toBeNull();
    expect(nextState(r, att({ conditions: "closed_timed", correct: true, at: D(40) }), 7).state).toBe("correct");
  });

  it("nextState records lastAttemptAt for closed attempts, never moving it backwards; timed/open leave it alone", () => {
    let r = nextState(row("unseen"), att({ conditions: "closed_untimed", correct: true, at: D(5) }), 7);
    expect(r.lastAttemptAt).toBe(D(5).toISOString());
    r = nextState(r, att({ conditions: "closed_untimed", correct: true, at: D(2) }), 7);
    expect(r.lastAttemptAt).toBe(D(5).toISOString());
    expect(nextState(r, att({ conditions: "open", correct: true, at: D(9) }), 7).lastAttemptAt).toBe(D(5).toISOString());
  });

  it("applyDecay never writes lastAttemptAt", () => {
    for (const s of ["correct", "retained"] as const) {
      const r = row(s, { lastCorrectAt: daysAgo(40), lastTimedCorrectAt: daysAgo(40), lastAttemptAt: daysAgo(40) });
      const out = applyDecay(r, now, 14);
      expect(out.state).toBe("decayed");
      expect(out.lastAttemptAt).toBe(daysAgo(40));
      expect(out.updatedAt).toBe(now.toISOString());
    }
    expect(applyDecay(row("correct", { lastCorrectAt: daysAgo(40) }), now, 14).lastAttemptAt).toBeNull();
  });
});

describe("one instant, one paper: a wrong question voids a right one on the same statement", () => {
  const D = (n: number) => new Date(now.getTime() + n * DAY);
  const wrong = att({ conditions: "closed_timed", correct: false }); // at `now`
  const right = att({ conditions: "closed_timed", correct: true }); //  at `now`

  it("establishes NO timed evidence whichever order the batch happens to run in", () => {
    // Q3 wrong and Q7 right, same statement, same timed paper, same instant. Batch order
    // is arbitrary, so neither order may certify exam-readiness off this paper.
    const base = row("attempted");
    const failFirst = nextState(nextState(base, wrong, 7), right, 7);
    const passFirst = nextState(nextState(base, right, 7), wrong, 7);
    expect(failFirst.lastTimedCorrectAt).toBeNull();
    expect(passFirst.lastTimedCorrectAt).toBeNull();
  });

  it("so one further timed paper a gap later cannot certify retained", () => {
    let r = nextState(nextState(row("attempted"), wrong, 7), right, 7);
    r = nextState(r, att({ conditions: "closed_timed", correct: true, at: D(7) }), 7);
    expect(r.state).toBe("correct");
    expect(r.lastTimedCorrectAt).toBe(D(7).toISOString());
    // only the one AFTER the failure counts, so retention needs a further gap
    expect(nextState(r, att({ conditions: "closed_timed", correct: true, at: D(14) }), 7).state)
      .toBe("retained");
  });

  it("pins the one remaining order-dependence: `state`, which is never a readiness claim", () => {
    // Accepted residual. Timed evidence (the thing that certifies exam-readiness) is
    // order-independent above; the coarse state still reflects whichever attempt the batch
    // applied last. Neither value overstates her grasp, so this is recorded, not fixed.
    const base = row("attempted");
    expect(nextState(nextState(base, wrong, 7), right, 7).state).toBe("correct");
    expect(nextState(nextState(base, right, 7), wrong, 7).state).toBe("attempted");
  });

  it("a date-only timestamp collapses a day to midnight, and that fails closed too", () => {
    // The doc comment asks callers for full ISO timestamps; nothing can enforce it, so a
    // morning failure and an evening pass logged as bare dates must still void.
    const dateOnly = new Date("2027-03-01");
    let r = nextState(row("attempted"), att({ conditions: "closed_timed", correct: false, at: dateOnly }), 7);
    r = nextState(r, att({ conditions: "closed_timed", correct: true, at: dateOnly }), 7);
    expect(r.lastTimedCorrectAt).toBeNull();
  });

  it("records lastFailureAt on failures only, and never moves it backwards", () => {
    let r = nextState(row("correct", { lastCorrectAt: daysAgo(1) }), att({ conditions: "closed_timed", correct: false, at: D(5) }), 7);
    expect(r.lastFailureAt).toBe(D(5).toISOString());
    r = nextState(r, att({ conditions: "closed_untimed", correct: false, at: D(2) }), 7);
    expect(r.lastFailureAt).toBe(D(5).toISOString());
    // passes, open/timed attempts and decay runs all leave it alone
    expect(nextState(r, att({ conditions: "closed_timed", correct: true, at: D(9) }), 7).lastFailureAt).toBe(D(5).toISOString());
    expect(nextState(r, att({ conditions: "open", correct: false, at: D(9) }), 7).lastFailureAt).toBe(D(5).toISOString());
    expect(applyDecay(row("correct", { lastCorrectAt: daysAgo(40), lastFailureAt: daysAgo(40) }), now, 14).lastFailureAt)
      .toBe(daysAgo(40));
  });

  it("a garbage lastFailureAt fails closed rather than waving the pass through", () => {
    const r = row("correct", { lastCorrectAt: daysAgo(30), lastTimedCorrectAt: daysAgo(30), lastFailureAt: "not-a-date" });
    const out = nextState(r, att({ conditions: "closed_timed", correct: true }), 7);
    expect(out.state).toBe("correct");
    expect(out.lastTimedCorrectAt).toBe(daysAgo(30));
  });

  it("a genuine pass after the failure is unaffected", () => {
    let r = nextState(row("attempted"), wrong, 7);
    r = nextState(r, att({ conditions: "closed_timed", correct: true, at: new Date(now.getTime() + 1) }), 7);
    expect(r.state).toBe("correct");
    expect(r.lastTimedCorrectAt).toBe(new Date(now.getTime() + 1).toISOString());
  });

  it("a mixed batch sharing one instant still promotes, in either order (pins `<`, not `<=`)", () => {
    // One upload, one instant: a closed untimed question and a closed timed question on
    // the same statement. The untimed one stamps lastAttemptAt = now but records no timed
    // evidence; if the timed one that follows it were read as LATE, the paper that should
    // have certified retention would quietly fail to.
    const base = row("correct", { lastCorrectAt: daysAgo(10), lastTimedCorrectAt: daysAgo(10), lastAttemptAt: daysAgo(10) });
    const untimedQ = att({ conditions: "closed_untimed", correct: true });
    const timedQ = att({ conditions: "closed_timed", correct: true });
    const untimedFirst = nextState(nextState(base, untimedQ, 7), timedQ, 7);
    const timedFirst = nextState(nextState(base, timedQ, 7), untimedQ, 7);
    expect(untimedFirst.state).toBe("retained");
    expect(timedFirst.state).toBe("retained");
    expect(untimedFirst.lastTimedCorrectAt).toBe(now.toISOString());
  });
});

describe("nextState: every return path writes the fields it claims to", () => {
  const D = (n: number) => new Date(now.getTime() + n * DAY);

  it("promotion to retained writes lastCorrectAt, lastTimedCorrectAt, lastAttemptAt and updatedAt", () => {
    // The single path that certifies exam-readiness. Dropping any one of these four writes
    // leaves a row that claims `retained` on stale timestamps, which then decays, promotes
    // or accepts late evidence off the wrong instant.
    const r = row("correct", {
      lastCorrectAt: daysAgo(10),
      lastTimedCorrectAt: daysAgo(10),
      lastAttemptAt: daysAgo(10),
      updatedAt: daysAgo(10),
    });
    const out = nextState(r, att({ conditions: "closed_timed", correct: true }), 7);
    expect(out.state).toBe("retained");
    expect(out.lastCorrectAt).toBe(now.toISOString());
    expect(out.lastTimedCorrectAt).toBe(now.toISOString());
    expect(out.lastAttemptAt).toBe(now.toISOString());
    expect(out.updatedAt).toBe(now.toISOString());
  });

  it("a pass on retained writes lastCorrectAt, lastAttemptAt and updatedAt", () => {
    for (const conditions of ["closed_timed", "closed_untimed"] as const) {
      const r = row("retained", {
        lastCorrectAt: daysAgo(10),
        lastTimedCorrectAt: daysAgo(10),
        lastAttemptAt: daysAgo(10),
        updatedAt: daysAgo(10),
      });
      const out = nextState(r, att({ conditions, correct: true }), 7);
      expect(out.state).toBe("retained");
      expect(out.lastCorrectAt).toBe(now.toISOString());
      expect(out.lastAttemptAt).toBe(now.toISOString());
      expect(out.updatedAt).toBe(now.toISOString());
    }
  });

  it("a non-promoting timed pass writes lastCorrectAt, lastAttemptAt and updatedAt", () => {
    const r = row("correct", {
      lastCorrectAt: daysAgo(2),
      lastTimedCorrectAt: daysAgo(2),
      lastAttemptAt: daysAgo(2),
      updatedAt: daysAgo(2),
    });
    const out = nextState(r, att({ conditions: "closed_timed", correct: true }), 7);
    expect(out.state).toBe("correct");
    expect(out.lastCorrectAt).toBe(now.toISOString());
    expect(out.lastAttemptAt).toBe(now.toISOString());
    expect(out.updatedAt).toBe(now.toISOString());
    expect(out.lastTimedCorrectAt).toBe(daysAgo(2)); // original anchor kept
  });

  it("an out-of-order failure never moves lastAttemptAt, lastFailureAt or updatedAt backwards", () => {
    // Moving lastAttemptAt backwards would LOWER the lateness bar, letting still-older
    // evidence back in; moving lastFailureAt backwards would un-void it.
    const r = row("correct", {
      lastCorrectAt: daysAgo(2),
      lastTimedCorrectAt: daysAgo(2),
      lastAttemptAt: daysAgo(2),
      lastFailureAt: daysAgo(2),
      updatedAt: daysAgo(2),
    });
    const out = nextState(r, att({ conditions: "closed_timed", correct: false, at: new Date(now.getTime() - 9 * DAY) }), 7);
    expect(out.state).toBe("attempted");
    expect(out.lastAttemptAt).toBe(daysAgo(2));
    expect(out.lastFailureAt).toBe(daysAgo(2));
    expect(out.updatedAt).toBe(daysAgo(2));
  });

  it("a LATE-LOGGED failure demotes retained and discards the later pass (fail-closed, deliberate)", () => {
    // She sits a timed paper on day -5 and leaves it in her bag; on day 0 another timed
    // paper certifies `retained`; then the day -5 paper is uploaded and it was a failure.
    // We cannot tell which reflects her current grasp, so the pessimistic reading wins:
    // demote and clear the anchor, discarding the genuine day-0 pass. She re-earns
    // retention with one more timed paper, because that pass is after lastFailureAt.
    let r = nextState(row("correct", { lastCorrectAt: daysAgo(10), lastTimedCorrectAt: daysAgo(10) }), att({ conditions: "closed_timed", correct: true }), 7);
    expect(r.state).toBe("retained");
    const lateFail = new Date(now.getTime() - 5 * DAY);
    r = nextState(r, att({ conditions: "closed_timed", correct: false, at: lateFail }), 7);
    expect(r.state).toBe("attempted");
    expect(r.lastTimedCorrectAt).toBeNull();
    expect(r.lastAttemptAt).toBe(now.toISOString()); // monotonic: the day-0 attempt stands
    expect(r.lastFailureAt).toBe(lateFail.toISOString());
    const re = nextState(r, att({ conditions: "closed_timed", correct: true, at: D(1) }), 7);
    expect(re.state).toBe("correct");
    expect(re.lastTimedCorrectAt).toBe(D(1).toISOString());
  });

  it("applyDecay never moves updatedAt backwards", () => {
    // Nothing reads updatedAt for a decision today, but nextState guards it on every path
    // and a decay run dated before the row's last write must not rewind it either.
    const r = row("correct", { lastCorrectAt: daysAgo(40), updatedAt: now.toISOString() });
    const out = applyDecay(r, new Date(now.getTime() - 3 * DAY), 14);
    expect(out.state).toBe("decayed");
    expect(out.updatedAt).toBe(now.toISOString());
  });
});

describe("nextState: purity and timestamps", () => {
  it("does not mutate its input", () => {
    const r = row("correct", { lastTimedCorrectAt: daysAgo(10), lastCorrectAt: daysAgo(10) });
    const snapshot = structuredClone(r);
    nextState(r, att({ conditions: "closed_timed", correct: true }), 7);
    expect(r).toEqual(snapshot);
  });

  it("keeps statementId and sets updatedAt to the attempt time on a change", () => {
    const out = nextState(row("unseen", { statementId: 42 }), att({ conditions: "closed_untimed", correct: true }), 7);
    expect(out.statementId).toBe(42);
    expect(out.updatedAt).toBe(now.toISOString());
  });

  it("lastCorrectAt never moves backwards when an older attempt is logged late", () => {
    const r = row("correct", { lastCorrectAt: daysAgo(1) });
    const out = nextState(r, att({ conditions: "closed_untimed", correct: true, at: new Date(now.getTime() - 9 * DAY) }), 7);
    expect(out.lastCorrectAt).toBe(daysAgo(1));
  });
});

describe("applyDecay", () => {
  it("leaves unseen, attempted and decayed alone", () => {
    for (const s of ["unseen", "attempted", "decayed"] as const) {
      const r = row(s, { lastCorrectAt: daysAgo(500), lastTimedCorrectAt: daysAgo(500) });
      expect(applyDecay(r, now, 14)).toEqual(r);
    }
  });

  it("correct inside the interval is untouched", () => {
    const r = row("correct", { lastCorrectAt: daysAgo(5) });
    expect(applyDecay(r, now, 14)).toEqual(r);
  });

  it("decays correct at exactly the interval (boundary decays: the safe side)", () => {
    expect(applyDecay(row("correct", { lastCorrectAt: daysAgo(14) }), now, 14).state).toBe("decayed");
    const justInside = new Date(now.getTime() - 14 * DAY + 1).toISOString();
    expect(applyDecay(row("correct", { lastCorrectAt: justInside }), now, 14).state).toBe("correct");
  });

  it("correct decay is measured from lastCorrectAt, whichever condition produced it", () => {
    const r = row("correct", { lastCorrectAt: daysAgo(30), lastTimedCorrectAt: daysAgo(1) });
    expect(applyDecay(r, now, 14).state).toBe("decayed");
  });

  it("retained decays too, measured from the last TIMED correct, not untimed practice", () => {
    const stale = row("retained", { lastCorrectAt: daysAgo(1), lastTimedCorrectAt: daysAgo(30) });
    expect(applyDecay(stale, now, 14).state).toBe("decayed");
    const fresh = row("retained", { lastCorrectAt: daysAgo(30), lastTimedCorrectAt: daysAgo(3) });
    expect(applyDecay(fresh, now, 14).state).toBe("retained");
  });

  it("missing or garbage timestamps decay (fail closed)", () => {
    expect(applyDecay(row("correct", { lastCorrectAt: null }), now, 14).state).toBe("decayed");
    expect(applyDecay(row("correct", { lastCorrectAt: "garbage" }), now, 14).state).toBe("decayed");
    expect(applyDecay(row("retained", { lastTimedCorrectAt: null }), now, 14).state).toBe("decayed");
  });

  it("a decayed row keeps its timestamps and gets updatedAt = now", () => {
    const r = row("correct", { lastCorrectAt: daysAgo(30), lastTimedCorrectAt: daysAgo(30) });
    const out = applyDecay(r, now, 14);
    expect(out.lastCorrectAt).toBe(r.lastCorrectAt);
    expect(out.lastTimedCorrectAt).toBe(r.lastTimedCorrectAt);
    expect(out.updatedAt).toBe(now.toISOString());
  });

  it("is idempotent and does not mutate its input", () => {
    const r = row("correct", { lastCorrectAt: daysAgo(30) });
    const snapshot = structuredClone(r);
    const once = applyDecay(r, now, 14);
    expect(r).toEqual(snapshot);
    expect(applyDecay(once, now, 14)).toEqual(once);
  });

  it("a decayed statement recovers only through a closed correct attempt, to correct, not retained", () => {
    const d = applyDecay(row("retained", { lastCorrectAt: daysAgo(40), lastTimedCorrectAt: daysAgo(40) }), now, 14);
    expect(nextState(d, att({ conditions: "closed_timed", correct: true }), 7).state).toBe("correct");
  });

  it("rejects a non-positive or non-finite interval", () => {
    for (const bad of [0, -3, Number.NaN]) {
      expect(() => applyDecay(row("correct", { lastCorrectAt: daysAgo(1) }), now, bad)).toThrow(RangeError);
    }
  });
});
