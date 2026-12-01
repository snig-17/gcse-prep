// The rules the UI must honour, tested on the view logic that app.js renders. Each test names the
// rule it protects; each was mutated (see the task report) to confirm it fails when the rule breaks.
import { describe, expect, it } from "vitest";
import indexHtml from "../public/index.html?raw";
import appJs from "../public/app.js?raw";
import {
  answersHtml, draftRevealHtml, STATE_LABELS, buildConfirmEdits, calibrationHtml, captureNotices, coverageHtml, draftCardHtml,
  escalationsHtml, noticesHtml, planNote, scoreFromTicks, todayHtml, todayItemHtml, ACTION_CONDITIONS,
  buildLevelConfirmEdits, levelMarks, satAtIso,
} from "../public/logic.js";

const draft = (o: Record<string, unknown> = {}) => ({
  id: 7, paperId: 1, questionNumber: "2b", at: "2027-01-15T10:00:00.000Z", conditions: "closed_untimed",
  marksAvailable: 4, marksAwarded: 2, questionType: "short",
  statements: [{ statementId: 10, correct: false }, { statementId: 11, correct: false }, { statementId: 12, correct: true }],
  losses: [{ statementId: 10, errorCategory: "missing_unit" }, { statementId: 11, errorCategory: "sig_figs" }],
  markPoints: [
    { idx: 0, text: "states that collisions are more frequent", statementId: 10, errorCategory: "missing_unit" },
    { idx: 1, text: "gives the unit as m/s", statementId: 11, errorCategory: "sig_figs" },
    { idx: 2, text: "uses the data from the table", statementId: 12, errorCategory: "data_not_quoted" },
    { idx: 3, text: "links rate to temperature", statementId: 12, errorCategory: "described_not_explained" },
  ],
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

  // ---- IMPORTANT (open finding 4): the unverified questionType label must leave a mark ----
  // `questionType` decides whether an answer gets a level picker or `marksAvailable` tick boxes,
  // and nothing cross-checks it. Where the model's own output contradicts its label she is told,
  // because the alternative is 16 invented tick boxes with no sign to her.
  it("a question whose type the model contradicts raises a notice on the card", () => {
    const n = captureNotices({
      pendingIds: [1], unmappedQuestions: [], skippedQuestions: [],
      questionTypeDoubts: [{ number: "6", marksAvailable: 16, questionType: "short", kind: "bands_on_non_levels" }],
    });
    expect(n).toHaveLength(1);
    expect(n[0].kind).toBe("question-type");
    expect(n[0].html).toMatch(/Question 6 \(16 marks\)/);
    expect(n[0].html).toMatch(/level descriptors/);
    expect(n[0].html).toMatch(/invented wording/);
    expect(n[0].html).toMatch(/teacher/);
  });

  it("a long answer with per-mark points and no bands raises one too, and both reach the HTML", () => {
    const result = {
      pendingIds: [1], unmappedQuestions: [], skippedQuestions: [],
      questionTypeDoubts: [
        { number: "5", marksAvailable: 6, questionType: "short", kind: "points_without_bands" },
        { number: "6<b>", marksAvailable: 16, questionType: "calculation", kind: "bands_on_non_levels" },
      ],
    };
    expect(captureNotices(result)).toHaveLength(2);
    const html = noticesHtml(result);
    expect(html).toMatch(/usually marked by levels/);
    expect(html).toContain("6&lt;b&gt;"); // model-supplied number, escaped like every other
    expect((html.match(/class="notice question-type"/g) ?? [])).toHaveLength(2);
  });

  it("a capture with no doubts raises none, and an older result without the field is fine", () => {
    expect(captureNotices({ pendingIds: [1], unmappedQuestions: [], skippedQuestions: [], questionTypeDoubts: [] })).toEqual([]);
    expect(captureNotices({ pendingIds: [1], unmappedQuestions: [], skippedQuestions: [] })).toEqual([]);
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
  it("marks lost but nothing attributed credits no statement", () => {
    const e = buildConfirmEdits(draft({ markPoints: [], statements: [{ statementId: 12, correct: true }] }), [true, false, false, false]);
    expect(e.statements).toEqual([{ statementId: 12, correct: false }]);
  });
});

describe("the tick list means something: tick identity decides the losses", () => {
  it("the point she did not tick is the loss, on its own statement and category", () => {
    // The AI blamed statement 10; she ticked that point and left 'gives the unit' (statement 11) blank.
    const e = buildConfirmEdits(draft(), [true, false, true, true]);
    expect(e.losses).toEqual([{ statementId: 11, errorCategory: "sig_figs" }]);
    expect(e.statements.find((s: any) => s.statementId === 10)!.correct).toBe(true);
    expect(e.statements.find((s: any) => s.statementId === 11)!.correct).toBe(false);
  });
  it("two untickeds on one statement make two losses, one per lost mark", () => {
    const e = buildConfirmEdits(draft(), [true, true, false, false]);
    expect(e.losses).toEqual([
      { statementId: 12, errorCategory: "data_not_quoted" }, { statementId: 12, errorCategory: "described_not_explained" },
    ]);
    expect(e.losses).toHaveLength(4 - e.marksAwarded);
  });
  it("the card shows each point's wording, escaped", () => {
    const html = draftCardHtml(draft({ markPoints: [{ idx: 0, text: "gives <b>unit</b>", statementId: 1, errorCategory: "spag" }] }));
    expect(html).toContain("gives &lt;b&gt;unit&lt;/b&gt;");
    expect(html).toMatch(/wording not available/); // the other three points
  });
  it("the card says nothing of the AI's reading or losses until she has locked her ticks", () => {
    const html = draftCardHtml(draft({ marksAwarded: 3 }));
    expect(html).not.toMatch(/\bAI\b/);
    expect(html).not.toMatch(/sig figs|missing unit/);
    expect(html).not.toMatch(/draft reading|Where the AI/);
    expect(html).toMatch(/Lock my ticks/);
  });
  it("after locking, the reveal shows her score beside the AI's and the loss list", () => {
    const html = draftRevealHtml(draft({ marksAwarded: 3 }), [true, true, true, false], { 10: { code: "1.1", text: "Cache" } });
    expect(html).toMatch(/You wrote <strong>3<\/strong> of 4. The AI's draft read 3 of 4/);
    expect(html).toMatch(/Where the AI thinks marks went/);
    expect(html).toMatch(/missing unit/);
    expect(html).toMatch(/class="confirm"/);
  });
});

describe("teacher's marks: third-party data, bounded, for confirmed answers", () => {
  const ans = { attemptId: 5, date: "2027-01-10T10:00:00.000Z", questionNumber: "3", paperCode: "J277/01", series: "2024-06", marksAvailable: 8, questionType: "extended_levels", selfMarks: 7, teacherMarks: null };
  it("the input is bounded to the marks available", () => {
    const html = answersHtml([ans]);
    expect(html).toMatch(/class="teacher-mark"[^>]*min="0"[^>]*max="8"[^>]*step="1"/);
  });
  it("an entered mark is shown for editing", () => {
    expect(answersHtml([{ ...ans, teacherMarks: 5 }])).toMatch(/value="5"/);
  });
  it("is not offered when there is nothing confirmed", () => {
    expect(answersHtml([])).not.toMatch(/<input/);
  });
});

describe("day-one trajectory is not a red 'behind'", () => {
  it("zero progress against a target of one reads as just starting", () => {
    const html = coverageHtml("4BI1", cov({ started: 0, targetByNow: 1, onTrack: false }) as any);
    expect(html).toMatch(/Just starting/);
    expect(html).not.toMatch(/Behind/);
    expect(html).not.toMatch(/class="behind"/);
  });
  it("a real shortfall still says behind", () => {
    const html = coverageHtml("4BI1", cov({ started: 5, targetByNow: 60, onTrack: false }) as any);
    expect(html).toMatch(/Behind the first-pass plan/);
  });
  it("nothing started once the target has grown past the grace margin is behind", () => {
    expect(coverageHtml("4BI1", cov({ started: 0, targetByNow: 30, onTrack: false }) as any)).toMatch(/Behind the first-pass plan/);
  });
});

describe("escaping", () => {
  it("statement and reason text cannot inject markup", () => {
    const html = todayItemHtml({ statementId: 1, action: "learn", reason: "<img src=x onerror=alert(1)>", estimatedMinutes: 5, subject: "J277", code: "1", text: "<script>x</script>", topicPath: "" } as any);
    expect(html).not.toMatch(/<img|<script/);
  });
});

// ---- CRITICAL 1 (final review): the Today screen must be able to record its own actions ----
describe("spec 7.3a: every Today card can record what she did", () => {
  const item = (o: Record<string, unknown> = {}) => ({
    statementId: 43, action: "learn", reason: "Not started yet: first pass", estimatedMinutes: 15,
    subject: "4BI1", code: "1.1", text: "Characteristics of living organisms", topicPath: "x", ...o,
  });

  it("offers a right/wrong control on the card, carrying the statement and the conditions", () => {
    const html = todayItemHtml(item());
    expect(html).toMatch(/Tested myself — got it right/);
    expect(html).toMatch(/Tested myself — got it wrong/);
    const buttons = html.match(/<button\b[^>]*>/g) ?? [];
    expect(buttons).toHaveLength(2);
    for (const b of buttons) expect(b).toMatch(/data-statement="43"/);
    expect(html).toMatch(/data-correct="1"/);
    expect(html).toMatch(/data-correct="0"/);
  });

  it("writes the condition its action means, and says so in words", () => {
    // §7.3a names exactly two conditions. `closed_timed` is not one of them and is not here:
    // see the CRITICAL block below.
    expect(ACTION_CONDITIONS).toEqual({ learn: "closed_untimed", retrieve: "closed_untimed", drill: "timed" });
    expect(todayItemHtml(item({ action: "learn" }))).toMatch(/data-conditions="closed_untimed"/);
    expect(todayItemHtml(item({ action: "retrieve" }))).toMatch(/data-conditions="closed_untimed"/);
    expect(todayItemHtml(item({ action: "drill" }))).toMatch(/data-conditions="timed"/);
  });

  it("the control has no score field: the attempt is one statement, right or wrong", () => {
    const html = todayItemHtml(item());
    expect(html).not.toMatch(/<input|<select|<textarea|contenteditable/i);
  });

  it("every item the queue can produce can be acted on", () => {
    for (const action of ["learn", "retrieve", "drill"]) {
      expect(todayHtml({ capacityMinutes: 60, items: [item({ action })] })).toMatch(/data-statement="43"/);
    }
    // a paper is acted on by uploading it, so its card carries a link, not a button
    expect(todayHtml({ capacityMinutes: 60, items: [item({ action: "paper" })] })).toMatch(/href="#log"/);
  });

  it("app.js posts it to the existing attempts endpoint and reloads the queue", () => {
    expect(appJs).toMatch(/post\("\/api\/attempts"/);
    expect(appJs).toMatch(/statementId: Number\(btn\.dataset\.statement\)/);
    expect(appJs).toMatch(/loadToday\(\)/);
  });
});

// ---- CRITICAL (open finding 1): a button press must not be able to certify exam-readiness ----
// The `paper` card used to write `closed_timed` - the ONE condition that can reach `retained` -
// from a button press, and describe() serves `paper` to every statement in state `correct`, so
// the tool's own promoted route from `correct` to `retained` for all 642 statements was two
// self-declarations. Its §7.3 action is an upload; the card must offer that and nothing else.
// (The boundary refusal is in test/attempts.test.ts and test/e2e.test.ts: this is the view.)
describe("spec 7.3a: no Today card can self-declare a timed closed-book check", () => {
  const item = (o: Record<string, unknown> = {}) => ({
    statementId: 43, action: "paper", reason: "Right so far", estimatedMinutes: 8,
    subject: "4BI1", code: "1.1", text: "Characteristics of living organisms", topicPath: "x", ...o,
  });

  it("offers no record button at all on a paper card", () => {
    const html = todayItemHtml(item());
    expect(html).not.toMatch(/<button/);
    expect(html).not.toMatch(/Tested myself/);
  });

  it("sends her to the Log screen to upload the script she sat", () => {
    const html = todayItemHtml(item());
    expect(html).toMatch(/href="#log"/);
    expect(html).toMatch(/upload the script with its mark scheme/);
    expect(html).toMatch(/cannot be recorded by pressing a button/);
  });

  it("no Today card carries closed_timed, whatever the action", () => {
    for (const action of ["learn", "retrieve", "drill", "paper", "something-new"]) {
      expect(todayItemHtml(item({ action }))).not.toMatch(/closed_timed/);
    }
  });

  // The minutes on a `paper` card are the task's budget share (8, ruling R34a), not the length of
  // the sitting it asks for. Printed verbatim above "Sit this under time, closed book, on paper",
  // "about 8 min" is a number that does not describe the task.
  it("claims no minutes on a paper card, and keeps them where they are true", () => {
    const html = todayItemHtml(item());
    expect(html).not.toMatch(/about 8 min/);
    expect(html).not.toMatch(/\d+\s*min\b/); // no minute figure at all, whatever the estimate
    expect(html).toMatch(/as long as the paper takes/);
    // the budget share itself is untouched, and the other actions still say their minutes
    expect(todayItemHtml(item({ action: "learn", estimatedMinutes: 15 }))).toMatch(/about 15 min/);
    expect(todayItemHtml(item({ action: "drill", estimatedMinutes: 10 }))).toMatch(/about 10 min/);
    // and an action with no record control of its own makes no claim either
    expect(todayItemHtml(item({ action: "future-action" }))).not.toMatch(/\d+\s*min\b/);
  });

  it("an action the view does not know gets the upload link, never a default condition", () => {
    // The old fallback was `?? "closed_untimed"`, so a new action silently got a button.
    const html = todayItemHtml(item({ action: "future-action" }));
    expect(html).not.toMatch(/<button/);
    expect(html).toMatch(/href="#log"/);
  });
});

describe("IMPORTANT 2: an escalated answer is marked where the teacher's mark is entered", () => {
  const answer = (o: Record<string, unknown> = {}) => ({
    attemptId: 9, date: "2027-03-05T09:00:00.000Z", questionNumber: "6", paperCode: "4BI1/1B", series: "2024-06",
    marksAvailable: 16, questionType: "extended_levels", selfMarks: 14, teacherMarks: null, ...o,
  });
  it("says which answers are the escalated ones", () => {
    expect(answersHtml([answer({ escalated: true })])).toMatch(/Take to your teacher/);
    expect(answersHtml([answer({ escalated: false })])).not.toMatch(/Take to your teacher/);
  });
});

// ---- CRITICAL 2 (final review): the tick list is applied to levels-marked answers ----
// Before the fix, draftCardHtml rendered `marksAvailable` checkboxes for EVERY question, so a
// History 16-marker or the J277 8-marker got 8 or 16 tick boxes labelled as mark-scheme wording the
// model had to invent, and the count became her score, her mastery evidence, her coverage and her
// calibration input. Design 7.2a: level descriptors, a single-choice picker, a flag not a verdict.
describe("design 7.2a: a levels-marked answer gets a level picker, never a tick list", () => {
  const bands = [
    { idx: 0, level: 1, marksFrom: 1, marksTo: 4, text: "simple statements, no judgement" },
    { idx: 1, level: 2, marksFrom: 5, marksTo: 8, text: "explains, with some support" },
    { idx: 2, level: 3, marksFrom: 9, marksTo: 12, text: "judgement against stated criteria" },
    { idx: 3, level: 4, marksFrom: 13, marksTo: 16, text: "sustained judgement, criteria stated" },
  ];
  const levelsDraft = (o: Record<string, unknown> = {}) =>
    draft({ questionType: "extended_levels", marksAvailable: 16, marksAwarded: 9, markPoints: [], levels: bands, losses: [], ...o });

  it("never multiplies marksAvailable into checkboxes", () => {
    const html = draftCardHtml(levelsDraft());
    expect(html).not.toMatch(/type="checkbox"/);
    const inputs = html.match(/<input\b[^>]*>/g) ?? [];
    expect(inputs).toHaveLength(4); // one per published level, NOT 16
    for (const i of inputs) expect(i).toMatch(/type="radio"/);
  });

  it("is single-choice: every radio shares one name", () => {
    const names = [...draftCardHtml(levelsDraft()).matchAll(/name="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(names).size).toBe(1);
  });

  it("shows each level's own descriptor, its band and the mark it records", () => {
    const html = draftCardHtml(levelsDraft());
    expect(html).toMatch(/judgement against stated criteria/);
    expect(html).toMatch(/9–12 marks; records 10/);
    expect(html).toMatch(/marked by level/);
    expect(html).not.toMatch(/Tick each point/);
  });

  it("still has no typed score anywhere", () => {
    expect(draftCardHtml(levelsDraft())).not.toMatch(/type="(number|text|range|tel)"|<textarea|contenteditable/i);
  });

  it("records the middle of the band she picked, bounded by the question", () => {
    expect(levelMarks(bands[0])).toBe(2);
    expect(levelMarks(bands[3])).toBe(14);
    const d = levelsDraft();
    expect(buildLevelConfirmEdits(d, 2).marksAwarded).toBe(10);
    expect(buildLevelConfirmEdits(d, 0).marksAwarded).toBe(2);
    expect(() => buildLevelConfirmEdits(d, 9)).toThrow();
    // the AI's own reading never leaks into what is recorded
    expect(buildLevelConfirmEdits(levelsDraft({ marksAwarded: 16 }), 0).marksAwarded).toBe(2);
  });

  it("attributes no loss, and credits a statement only on the top band", () => {
    const d = levelsDraft();
    expect(buildLevelConfirmEdits(d, 3).losses).toEqual([]);
    expect(buildLevelConfirmEdits(d, 3).statements.every((s: any) => s.correct)).toBe(true);
  });

  // ---- IMPORTANT (open finding 2): a strong answer must not destroy evidence ----
  // A sub-top band used to write `correct: false` for every statement the answer touched. That is
  // not withholding credit, it is asserting a failure the mark scheme cannot attribute: it demotes
  // a `retained` statement to `attempted`, clears its timed anchor, and stamps lastFailureAt, which
  // voids any CORRECT answer at the same instant elsewhere in that paper. A Level 3 of 4 on a
  // 16-marker is 9-12 marks - grade-9 territory - not a failed attempt.
  it("a band below the top ABSTAINS: no statement evidence either way", () => {
    const d = levelsDraft();
    for (const band of [0, 1, 2]) {
      const edits = buildLevelConfirmEdits(d, band);
      expect(edits.statements, `band ${band}`).toEqual([]);
      expect(edits.losses, `band ${band}`).toEqual([]);
      // the marks still reach the ledger: abstaining is about topic evidence, not the score
      expect(edits.marksAwarded, `band ${band}`).toBeGreaterThan(0);
    }
    // No payload from a levels card may ever assert a statement failure.
    for (const band of [0, 1, 2, 3]) {
      expect(buildLevelConfirmEdits(d, band).statements.some((s: any) => s.correct === false)).toBe(false);
    }
  });

  it("says out loud that a sub-top band records nothing about her topics", () => {
    expect(draftRevealHtml(levelsDraft(), 1)).toMatch(/neither credits them nor counts against them/);
    expect(draftRevealHtml(levelsDraft(), 3)).toMatch(/top band credits every topic/);
  });

  it("says nothing of the AI's reading until she has locked her level", () => {
    const html = draftCardHtml(levelsDraft());
    expect(html).not.toMatch(/\b9 of 16\b|AI/);
    expect(html).toMatch(/class="reveal"><\/div>/);
  });

  it("after locking, the AI's reading is a disagreement FLAG and points at her teacher", () => {
    const html = draftRevealHtml(levelsDraft(), 2);
    expect(html).toMatch(/Level 3/);
    expect(html).toMatch(/flag, not a verdict/);
    expect(html).toMatch(/not reliable enough/);
    expect(html).toMatch(/teacher/);
    // the AI's 9 sits inside the 9-12 band she picked, and that is said plainly
    expect(html).toMatch(/sits inside the level you picked/);
    expect(draftRevealHtml(levelsDraft(), 0)).toMatch(/a different level from the one you picked/);
  });

  it("with no descriptors it offers nothing to mark against and sends her to her teacher", () => {
    const html = draftCardHtml(levelsDraft({ levels: [] }));
    expect(html).not.toMatch(/<input/);
    expect(html).toMatch(/take the answer to your teacher/i);
    expect(html).toMatch(/Reject draft/);
  });

  it("a short or calculation question still gets its real tick list", () => {
    const html = draftCardHtml(draft({ questionType: "short" }));
    expect((html.match(/type="checkbox"/g) ?? [])).toHaveLength(4);
    expect(html).not.toMatch(/type="radio"/);
  });

  it("app.js uses the level payload for a levels card and the ticks for the others", () => {
    expect(appJs).toMatch(/buildLevelConfirmEdits/);
    expect(appJs).toMatch(/isLevelsAnswer\(draft\)/);
  });
});

// ---- IMPORTANT 6 (final review): the Log form must ask when the paper was sat ----
describe("the sitting date on the Log form", () => {
  it("the form has a date input, defaulting to today in app.js", () => {
    expect(indexHtml).toMatch(/<input id="sat-at" type="date"/);
    expect(indexHtml).toMatch(/When did you sit this\?/);
    expect(appJs).toMatch(/#sat-at/);
    expect(appJs).toMatch(/satAt: satAtIso\(\$\("#sat-at"\)\.value\)/);
  });

  it("today keeps the time of day; an earlier date becomes midday UTC; nonsense falls back to now", () => {
    const now = new Date("2027-03-01T09:17:42.000Z");
    expect(satAtIso("2027-03-01", now)).toBe("2027-03-01T09:17:42.000Z");
    expect(satAtIso("2027-02-19", now)).toBe("2027-02-19T12:00:00.000Z");
    for (const bad of ["", "19/02/2027", null, undefined]) expect(satAtIso(bad as any, now)).toBe(now.toISOString());
  });

  it("is always a full ISO instant with a zone: the state machine rejects anything less", () => {
    const now = new Date("2027-03-01T09:17:42.000Z");
    for (const v of ["2027-03-01", "2027-02-19", "nonsense"]) {
      expect(satAtIso(v, now)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    }
  });
});
