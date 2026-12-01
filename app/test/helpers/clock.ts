// Pin the wall clock for a test file.
//
// WHY. db/attempts.ts refuses a future-dated attempt (open finding 3: a future
// `lastTimedCorrectAt` makes applyDecay compute a NEGATIVE elapsed, which is finite and below any
// interval, so the row reads "fresh" for ever - `retained` that can never decay, with nothing to
// surface it). The fixtures in the files that use this are written in her real timeline - GCSEs in
// May/June 2027 - so the clock is pinned INSIDE that timeline rather than the fixtures being
// dragged into the past. It also makes those files mean the same thing whatever today's date is,
// which is how their dates came to count as "future" in the first place.
//
// Only Date is faked: faking timers as well would stall the awaited D1 work in these files.
//
// AND IT FREEZES. Inside a pinned file time does not advance: every `Date.now()` returns the same
// instant for the whole run, so two attempts recorded without an explicit `at` are CONCURRENT, not
// seconds apart, and they engage domain/mastery.ts's same-instant rules - which exist for one
// paper's per-question batch, where sharing an instant is correct. A wrong answer and a right one
// at the same instant leave the right one `voided` (at-or-before the last failure), in either
// processing order; and two timed correct answers at one instant are nowhere near
// DEFAULT_RETAIN_GAP_DAYS apart, so they certify nothing. It fails CLOSED, which is the safe
// direction, but a future test that expects two undated attempts to progress will behave unlike
// the real clock. Pass an explicit `at`, spaced, whenever the order or the gap is the point.
import { afterAll, beforeAll, vi } from "vitest";

export function pinClock(iso: string): void {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(iso));
  });
  afterAll(() => vi.useRealTimers());
}
