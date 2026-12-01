// The rules the UI must honour, tested on the view logic that app.js renders. Each test names the
// rule it protects; each was mutated (see the task report) to confirm it fails when the rule breaks.
import { describe, expect, it } from "vitest";
import indexHtml from "../public/index.html?raw";
import appJs from "../public/app.js?raw";
import {
  STATE_LABELS, buildConfirmEdits, calibrationHtml, captureNotices, coverageHtml, draftCardHtml,
  escalationsHtml, noticesHtml, planNote, scoreFromTicks, todayHtml, todayItemHtml,
} from "../public/logic.js";

const draft = (o: Record<string, unknown> = {}) => ({
  id: 7, paperId: 1, questionNumber: "2b", at: "2027-01-15T10:00:00.000Z", conditions: "closed_untimed",
  marksAvailable: 4, marksAwarded: 2, questionType: "short",
  statements: [{ statementId: 10, correct: false }, { statementId: 11, correct: false }, { statementId: 12, correct: true }],
  losses: [{ statementId: 10, errorCategory: "missing_unit" }, { statementId: 11, errorCategory: "sig_figs" }],
  ...o,
});

const cov = (o: Record<string, unknown> = {}) => ({
  statements: 176, unseen: 150, attempted: 10, correct: 8, retained: 3, decayed: 5, started: 26, targetByNow: 20, onTrack: true,
  planEnd: "2027-04-26T00:00:00.000Z", planEndSource: "unverified", datesUnverified: true,
  nextExam: { paperNumber: 1, date: "2027-05-10T00:00:00.000Z", verified: false }, ...o,
});

describe("rule 3: no score field anywhere; the score is computed from ticks", () => {
  it("the score is the number of ticked mark points and nothing else", () => {
    expect(scoreFromTicks([true, false, true, false])).toBe(2);
    // a draft whose own marksAwarded says 2 must not leak into the result
    expect(buildConfirmEdits(draft({ marksAwarded: 2 }), [true, true, true, true]).marksAwarded).toBe(4);
    expect(buildConfirmEdits(draft({ marksAwarded: 4 }), [false, false, false, false]).marksAwarded).toBe(0);
    expect(() => buildConfirmEdits(draft(), [true, true])).toThrow(); // one tick per mark point
    expect(scoreFromTicks(["yes" as any, 1 as any, true])).toBe(1); // only a literal true counts
  });
  it("the confirmation card offers checkboxes only, never a typed score", () => {
    const html = draftCardHtml(draft());
    const inputs = html.match(/<input\b[^>]*>/g) ?? [];
    expect(inputs).toHaveLength(4);
    for (const i of inputs) expect(i).toMatch(/type="checkbox"/);
    expect(html).not.toMatch(/type="(number|text|range|tel)"|<textarea|contenteditable/i);
  });
  it("no input in the page is a score or marks field", () => {
    for (const tag of indexHtml.match(/<input\b[^>]*>/g) ?? []) {
      expect(tag).not.toMatch(/type="(number|range|tel)"/);
      expect(tag).not.toMatch(/(id|name)="[^"]*(score|marks?\b|awarded)/i);
    }
    // app.js never builds a mark itself: marks reach the server only through buildConfirmEdits
    expect(appJs).not.toMatch(/marksAwarded|\.score\b|score:/);
  });
});

describe("rule 6: datesUnverified is surfaced on Today", () => {
  const item = { statementId: 1, action: "learn", reason: "Not started yet: first pass", estimatedMinutes: 15, subject: "J277", code: "1.1.1", text: "Cache", topicPath: "x" };
  it("an item resting on unverified dates says so", () => {
    expect(todayItemHtml({ ...item, datesUnverified: true })).toMatch(/Exam date unconfirmed/);
  });
  it("a verified item does not cry wolf", () => {
    expect(todayItemHtml(item)).not.toMatch(/unconfirmed/i);
  });
  it("every item shows its action and its reason", () => {
    const html = todayHtml({ generatedAt: "", capacityMinutes: 60, items: [item] } as any);
    expect(html).toContain("Learn");
    expect(html).toContain("Not started yet: first pass");
  });
});

describe("rules 7 and 8: totalMarksMismatch and skippedQuestions reach her", () => {
  it("a mismatch says how far off and that a question may be missing", () => {
    const html = noticesHtml({ pendingIds: [1], totalMarksMismatch: { expected: 80, actual: 71 }, unmappedQuestions: [], skippedQuestions: [] });
    expect(html).toMatch(/80 marks/);
    expect(html).toMatch(/71/);
    expect(html).toMatch(/missed entirely/);
  });
  it("skipped questions are described by shape only", () => {
    const n = captureNotices({ pendingIds: [], unmappedQuestions: [], skippedQuestions: [{ position: 3, shape: "40 chars: 0 digits, 31 letters" }] });
    expect(n).toHaveLength(1);
    expect(n[0].html).toMatch(/question 3/);
    expect(n[0].html).toMatch(/40 chars: 0 digits, 31 letters/);
  });
  it("a clean capture raises nothing", () => {
    expect(captureNotices({ pendingIds: [1], unmappedQuestions: [], skippedQuestions: [] })).toEqual([]);
  });
  it("unmapped questions are listed and escaped", () => {
    expect(noticesHtml({ pendingIds: [], unmappedQuestions: ["3<b>"], skippedQuestions: [] })).toContain("3&lt;b&gt;");
  });
});

describe("rule 5 and 10: coverage wording", () => {
  it("onTrack reads 'first pass', never 'mastered'", () => {
    for (const onTrack of [true, false]) {
      const html = coverageHtml("4BI1", cov({ onTrack }) as any);
      expect(html).toMatch(/First pass: 26 of 176/);
      expect(html).toMatch(onTrack ? /Ahead of the first-pass plan/ : /Behind the first-pass plan/);
      expect(html).not.toMatch(/master/i);
    }
  });
  it("the plan end and the next exam are separate statements that can disagree", () => {
    const html = coverageHtml("4BI1", cov() as any);
    expect(html).toMatch(/Plan: first pass finished by 26 Apr 2027/);
    expect(html).toMatch(/Next exam: Paper 1 on 10 May 2027 \(date unconfirmed; your revision spacing ignores it\)/);
    expect(html.match(/26 Apr 2027/g)).toHaveLength(1);
    expect(html.match(/10 May 2027/g)).toHaveLength(1);
  });
  it("a confirmed next exam is labelled confirmed", () => {
    expect(coverageHtml("0992", cov({ nextExam: { paperNumber: 2, date: "2027-05-19T00:00:00.000Z", verified: true }, planEndSource: "verified", datesUnverified: false }) as any)).toMatch(/Paper 2 on 19 May 2027 \(date confirmed\)/);
  });
  it("no upcoming paper says so rather than inventing a date", () => {
    expect(coverageHtml("4BI1", cov({ nextExam: null }) as any)).toMatch(/Next exam: no upcoming date on record/);
  });
});

describe("rule 11: a moved plan end is information, not a drop", () => {
  it("explains the move as new information and says progress is unchanged", () => {
    const note = planNote("2027-06-01T00:00:00.000Z", "2027-04-26T00:00:00.000Z")!;
    expect(note).toMatch(/exam-date information changed/);
    expect(note).toMatch(/unchanged/);
    expect(note).not.toMatch(/drop|fell|lost|behind/i);
  });
  it("says nothing when nothing moved or nothing was seen before", () => {
    expect(planNote(null, "2027-04-26T00:00:00.000Z")).toBeNull();
    expect(planNote("2027-04-26T00:00:00.000Z", "2027-04-26T00:00:00.000Z")).toBeNull();
  });
  it("is rendered on the subject card", () => {
    expect(coverageHtml("4BI1", cov() as any, "2027-06-01T00:00:00.000Z")).toMatch(/plan-note/);
  });
});

describe("rule 9: calibration is labelled as measured on flagged answers", () => {
  it("never calls the figure an average generosity", () => {
    const html = calibrationHtml({ meanGapPercent: 8.04, sampleSize: 5 });
    expect(html).toMatch(/Measured on flagged answers/);
    expect(html).toMatch(/8% above|8\.0% above/);
    expect(html).toMatch(/leans high/);
    expect(html).not.toMatch(/average generosity|your generosity/i);
  });
  it("shows no number below the minimum sample", () => {
    const html = calibrationHtml(null);
    expect(html).toMatch(/at least 3/);
    expect(html).not.toMatch(/\d+(\.\d)?%/);
  });
  it("escalations list the answers to take to the teacher", () => {
    const html = escalationsHtml([{ attemptId: 1, date: "2027-01-10T10:00:00.000Z", questionType: "extended_levels", marksAvailable: 16, selfMarks: 12, otherSource: "ai", otherMarks: 8, gap: 4, direction: "generous" }]);
    expect(html).toMatch(/Take these to your teacher/);
    expect(html).toMatch(/16-mark levels answer/);
  });
});

describe("rule 13: a decayed topic needs a timed check; it is never 'forgotten'", () => {
  it("the decayed label and the coverage card say so", () => {
    expect(STATE_LABELS.decayed).toBe("Needs a timed check");
    const html = coverageHtml("4BI1", cov() as any);
    expect(html).toMatch(/Needs a timed check/);
    expect(html).not.toMatch(/forgot|forgotten|lost/i);
  });
});

describe("rule 12: the edit payload resupplies both losses and statements", () => {
  it("ticking every point restores every statement, with both fields present", () => {
    const e = buildConfirmEdits(draft(), [true, true, true, true]);
    expect(e.losses).toEqual([]);
    expect(e.statements).toEqual([
      { statementId: 10, correct: true }, { statementId: 11, correct: true }, { statementId: 12, correct: true },
    ]);
  });
  it("losses are trimmed to the marks lost and only kept losses stay incorrect", () => {
    const e = buildConfirmEdits(draft(), [true, true, true, false]); // 1 mark lost
    expect(e.losses).toEqual([{ statementId: 10, errorCategory: "missing_unit" }]);
    expect(e.statements.find((s: any) => s.statementId === 10)!.correct).toBe(false);
    expect(e.statements.find((s: any) => s.statementId === 11)!.correct).toBe(true);
  });
  it("marks lost but nothing attributed credits no statement", () => {
    const e = buildConfirmEdits(draft({ losses: [], statements: [{ statementId: 12, correct: true }] }), [true, false, false, false]);
    expect(e.statements).toEqual([{ statementId: 12, correct: false }]);
  });
});

describe("escaping", () => {
  it("statement and reason text cannot inject markup", () => {
    const html = todayItemHtml({ statementId: 1, action: "learn", reason: "<img src=x onerror=alert(1)>", estimatedMinutes: 5, subject: "J277", code: "1", text: "<script>x</script>", topicPath: "" } as any);
    expect(html).not.toMatch(/<img|<script/);
  });
});
