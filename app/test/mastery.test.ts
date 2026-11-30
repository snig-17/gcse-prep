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
    let r = row("correct", { lastCorrectAt: daysAgo(30) });
    for (let i = 0; i < 5; i++) r = nextState(r, att({ conditions: "closed_untimed", correct: true }), 7);
    expect(r.state).toBe("correct");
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
          expect(nextState(r, att({ conditions, correct }), 7)).toEqual(r);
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
    expect(nextState(r, bad as Attempt, 7)).toEqual(r);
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
    const r = row("correct", { lastTimedCorrectAt: daysAgo(1) });
    expect(nextState(r, att({ conditions: "closed_timed", correct: true, at: new Date(now.getTime() - 20 * DAY) }), 7).state)
      .toBe("correct");
  });

  it("a garbage anchor timestamp cannot promote (fails closed)", () => {
    const r = row("correct", { lastTimedCorrectAt: "not-a-date" });
    expect(nextState(r, timed, 7).state).toBe("correct");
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
