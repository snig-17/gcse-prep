// Pure view logic for the three screens: no DOM, no fetch. Every function takes data and
// returns data or an HTML string, so the rules the UI must keep are testable (test/ui.test.ts)
// and app.js stays thin wiring. All interpolated text goes through esc().

export const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2027-05-10T00:00:00.000Z" -> "10 May 2027". Fixed UTC formatting: no locale, no timezone drift. */
export function fmtDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "unknown date";
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export const SUBJECT_NAMES = { J277: "Computer Science", "4BI1": "Biology", "4CH1": "Chemistry", "4PH1": "Physics", "1HI0": "History" };
export const subjectName = (code) => SUBJECT_NAMES[code] ?? code;

const humanise = (key) => String(key).replace(/_/g, " ");

// ---- Mastery wording ---------------------------------------------------------------------------
// `decayed` is a clock event on the TIMED anchor, not evidence she forgot: a topic she is actively
// revising untimed lands here. The words must say "do a timed check", never "forgotten".
export const STATE_LABELS = {
  unseen: "Not started",
  attempted: "Attempted",
  correct: "Right so far",
  retained: "Retained",
  decayed: "Needs a timed check",
};

// ---- Marking: the tick list --------------------------------------------------------------------
/**
 * The score is the number of mark points she ticked. There is no other input. `ticks` is one
 * boolean per mark available; only a literal `true` counts.
 */
export function scoreFromTicks(ticks) {
  return ticks.filter((t) => t === true).length;
}

/**
 * The confirm payload for a draft, from her ticks. Tick identity decides the losses: each point she
 * did NOT tick is a lost mark on the statement that point tests, with that point's error category.
 * (The AI's own loss list is not consulted: it is hidden from her until she has committed, and her
 * ticks, not its guess, say where marks went.)
 *
 * It ALWAYS supplies both `losses` and `statements`: sending `losses: []` alone would leave every
 * statement incorrect (the draft's own statement results are kept when `statements` is omitted), so
 * restoring a statement needs both. A statement is incorrect only if a loss names it. When marks were
 * lost but no missed point names a statement we cannot say which one, so none is credited (the same
 * rule the capture pipeline applies to its own drafts).
 */
export function buildConfirmEdits(draft, ticks) {
  if (!Array.isArray(ticks) || ticks.length !== draft.marksAvailable) {
    throw new Error("one tick per mark point is required");
  }
  const marksAwarded = scoreFromTicks(ticks);
  const lost = draft.marksAvailable - marksAwarded;
  const points = draft.markPoints ?? [];
  const losses = [];
  ticks.forEach((t, i) => {
    const p = points[i];
    if (t !== true && p && p.statementId != null && p.errorCategory) {
      losses.push({ statementId: p.statementId, errorCategory: p.errorCategory });
    }
  });
  const lossIds = new Set(losses.map((l) => l.statementId));
  const unattributed = lost > 0 && losses.length === 0;
  const statements = (draft.statements ?? []).map((s) => ({
    statementId: s.statementId,
    correct: !unattributed && !lossIds.has(s.statementId),
  }));
  return { marksAwarded, losses, statements };
}

// ---- Marking: levels-marked answers (design 7.2a) ----------------------------------------------
// A History 16-marker and the J277 8-marker have LEVEL DESCRIPTORS, not per-mark points. The first
// build rendered `marksAvailable` tick boxes for them against wording the model had to invent, and
// recorded the count as her score, her mastery evidence, her coverage and her calibration input.
// Here a levels answer gets a single-choice level picker and nothing else; the AI's reading is a
// disagreement flag, never a verdict, and every such answer is eligible for teacher escalation.

export const isLevelsAnswer = (draft) => draft.questionType === "extended_levels";

/**
 * The mark a chosen level records: the middle of the band, floored. A level is a judgement against
 * published criteria (which keeps the no-typed-score rule), so SOME mark has to be derived from the
 * band; the middle is the only choice that is neither generous nor harsh, and the card says the
 * number out loud. The real check on a levels answer is her teacher, not this arithmetic.
 */
export function levelMarks(level) {
  return Math.floor((level.marksFrom + level.marksTo) / 2);
}

/**
 * The confirm payload for a levels draft, from the level she picked. No loss can be attributed:
 * a levels mark scheme names no per-mark points, so nothing says WHICH statement a missing mark
 * belongs to. So: credit every statement on the TOP band, and on any band below it ABSTAIN -
 * `statements: []`, no statement evidence either way.
 *
 * WHY ABSTAIN RATHER THAN `correct: false`. Writing false is not withholding credit, it is
 * asserting a FAILURE the mark scheme cannot attribute, and db/mastery.ts treats a closed-book
 * failure as strong evidence: it demotes a `retained` statement to `attempted`, clears
 * `lastTimedCorrectAt`, and stamps `lastFailureAt`, which voids any CORRECT answer at the same
 * instant anywhere else in that paper. So a Level 3 of 4 on a 16-marker - 9-12 marks, grade-9
 * territory - used to destroy a statement's genuine timed evidence and could wipe a whole
 * paper's evidence for every statement the 16-marker touched. Spec 7.4 licenses withholding
 * credit, not asserting a failure: an 11-of-16 is not a failed attempt.
 *
 * Nothing is lost by abstaining. The marks stay in the ledger (marksAwarded is still recorded,
 * so calibration and the mark readings are unaffected), and the answer stays on the escalation
 * list, which 7.2a says is where a levels answer's real check lives.
 */
export function buildLevelConfirmEdits(draft, chosenIndex) {
  const levels = draft.levels ?? [];
  const chosen = levels[chosenIndex];
  if (!chosen) throw new Error("pick the level your answer meets");
  const marksAwarded = Math.min(levelMarks(chosen), draft.marksAvailable);
  const topBand = chosenIndex === levels.length - 1;
  return {
    marksAwarded,
    losses: [],
    statements: topBand ? (draft.statements ?? []).map((s) => ({ statementId: s.statementId, correct: true })) : [],
  };
}

/** The level picker: one radio per published band. Never `marksAvailable` checkboxes. */
export function levelPickerHtml(draft) {
  const levels = draft.levels ?? [];
  if (!levels.length) {
    return `<p class="flag">This is a levels-marked answer and no level descriptors came back for it, so there is
  nothing honest to mark it against here. Reject this draft and take the answer to your teacher.</p>`;
  }
  const items = levels
    .map(
      (l, i) => `<li><label class="level"><input type="radio" class="level-pick" name="level-${esc(draft.id)}" value="${esc(i)}" data-draft="${esc(draft.id)}">
    <span><strong>Level ${esc(l.level)}</strong> <span class="muted">(${esc(l.marksFrom)}–${esc(l.marksTo)} marks; records ${esc(levelMarks(l))})</span><br>${esc(l.text)}</span></label></li>`,
    )
    .join("");
  return `<ul class="levels">${items}</ul>`;
}

/**
 * One card per pending draft: the mark points, with the mark scheme's own wording, to tick. It
 * deliberately says NOTHING of the AI's reading or its loss list: seeing the model's number first
 * invites her to copy it, which would contaminate the self-versus-AI gap that calibration measures.
 * Those appear only after she commits (draftRevealHtml). No score input exists here.
 * @param {any} draft
 */
export function draftCardHtml(draft) {
  // A levels answer NEVER multiplies marksAvailable into checkboxes (design 7.2a).
  if (isLevelsAnswer(draft)) {
    return `<article class="draft levels-draft" data-draft="${esc(draft.id)}" data-marks="${esc(draft.marksAvailable)}" data-levels="1">
  <header><h3>Question ${esc(draft.questionNumber)}</h3><span class="muted">${esc(draft.marksAvailable)} marks, marked by level</span></header>
  <p class="hint">This one is marked against level descriptors, not a list of points. Read your answer against each level and pick the one it meets.</p>
  ${levelPickerHtml(draft)}
  <div class="reveal"></div>
  <div class="actions"><button type="button" class="commit" data-draft="${esc(draft.id)}">Lock my level and compare</button>
  <button type="button" class="reject secondary" data-draft="${esc(draft.id)}">Reject draft</button></div>
</article>`;
  }
  const points = Array.from({ length: draft.marksAvailable }, (_, i) => {
    const p = (draft.markPoints ?? [])[i];
    const label = p && p.text ? esc(p.text) : `Mark point ${i + 1} <span class="muted">(wording not available)</span>`;
    return `<label class="point"><input type="checkbox" class="tick" data-draft="${esc(draft.id)}" data-i="${i}"> <span>${label}</span></label>`;
  }).join("");
  return `<article class="draft" data-draft="${esc(draft.id)}" data-marks="${esc(draft.marksAvailable)}">
  <header><h3>Question ${esc(draft.questionNumber)}</h3><span class="muted">${esc(draft.marksAvailable)} marks</span></header>
  <p class="hint">Tick each point that your answer actually made. Read your own answer against each one.</p>
  <div class="points">${points}</div>
  <p class="computed" aria-live="polite">You wrote <strong class="written">0</strong> of ${esc(draft.marksAvailable)} points</p>
  <div class="reveal"></div>
  <div class="actions"><button type="button" class="commit" data-draft="${esc(draft.id)}">Lock my ticks and compare</button>
  <button type="button" class="reject secondary" data-draft="${esc(draft.id)}">Reject draft</button></div>
</article>`;
}

/**
 * Shown only after she has locked her ticks (or her level). `labels` maps statementId ->
 * { code, text }. For a levels answer `ticks` is the chosen level's index: the comparison is
 * worded as a DISAGREEMENT FLAG, because LLM marking against levels descriptors is not reliable
 * enough to be authoritative and must not be presented as if it were (design 7.2 and 7.2a).
 */
export function draftRevealHtml(draft, ticks, labels = {}) {
  if (isLevelsAnswer(draft)) return levelRevealHtml(draft, ticks);
  const mine = scoreFromTicks(ticks);
  const lost = (draft.losses ?? [])
    .map((l) => {
      const st = labels[l.statementId];
      const what = st ? `${esc(st.code)} ${esc(st.text)}` : `statement ${esc(l.statementId)}`;
      return `<li>${what} <span class="tag">${esc(humanise(l.errorCategory))}</span></li>`;
    })
    .join("");
  return `<p class="compare">You wrote <strong>${esc(mine)}</strong> of ${esc(draft.marksAvailable)}. The AI's draft read ${esc(draft.marksAwarded)} of ${esc(draft.marksAvailable)}.${
    mine === draft.marksAwarded ? "" : " These differ: check the points you and the AI disagree on against the mark scheme."
  }</p>
  ${lost ? `<details open><summary>Where the AI thinks marks went</summary><ul class="losses">${lost}</ul></details>` : ""}
  <p><button type="button" class="confirm" data-draft="${esc(draft.id)}">Confirm ${esc(mine)} of ${esc(draft.marksAvailable)}</button></p>`;
}

/** The levels comparison: a flag she may disagree with, and a push towards her teacher. */
export function levelRevealHtml(draft, chosenIndex) {
  const levels = draft.levels ?? [];
  const chosen = levels[chosenIndex];
  if (!chosen) return `<p class="flag">Pick the level your answer meets first.</p>`;
  const mine = Math.min(levelMarks(chosen), draft.marksAvailable);
  const inBand = draft.marksAwarded >= chosen.marksFrom && draft.marksAwarded <= chosen.marksTo;
  // What a band below the top records about her topics: nothing, in either direction. Said out
  // loud, because the alternative she might assume - that a good-but-not-top answer counts
  // against those topics - is what the code used to do, and it is not true (buildLevelConfirmEdits).
  const topBand = chosenIndex === levels.length - 1;
  const evidence = topBand
    ? `<p class="muted small">The top band credits every topic this answer covers.</p>`
    : `<p class="muted small">This records the marks, and nothing either way about the topics it covers: a levels mark scheme cannot say which topic a missing mark came from, so it neither credits them nor counts against them.</p>`;
  return `<p class="compare">You judged this <strong>Level ${esc(chosen.level)}</strong> (${esc(chosen.marksFrom)}–${esc(chosen.marksTo)} marks), which records ${esc(mine)} of ${esc(draft.marksAvailable)}. The AI read it as ${esc(draft.marksAwarded)} of ${esc(draft.marksAvailable)}.</p>
  ${evidence}
  <p class="flag">${
    inBand
      ? "That sits inside the level you picked."
      : "That is a different level from the one you picked."
  } This is a flag, not a verdict: a model marking against level descriptors is not reliable enough to settle it, so take this answer to your teacher. It is on your escalation list for exactly that.</p>
  <p><button type="button" class="confirm" data-draft="${esc(draft.id)}">Confirm Level ${esc(chosen.level)} (${esc(mine)} of ${esc(draft.marksAvailable)})</button></p>`;
}

/**
 * What she must be told about a capture before confirming. Numbers and shapes only: question
 * numbers come from the model and skipped ones are described by length and character mix, never
 * echoed. Question text and mark-scheme text are never here.
 */
export function captureNotices(result) {
  const out = [];
  const m = result?.totalMarksMismatch;
  if (m) {
    out.push({
      kind: "marks-mismatch",
      html: `<strong>The marks do not add up.</strong> The paper is worth ${esc(m.expected)} marks but the questions found add up to ${esc(m.actual)}. ${
        m.actual < m.expected ? "A question may have been missed entirely: check the paper before you trust the totals." : "Something was counted twice: check before you confirm."
      }`,
    });
  }
  const skipped = result?.skippedQuestions ?? [];
  if (skipped.length) {
    const parts = skipped.map((s) => `question ${esc(s.position)} (${esc(s.shape)})`).join("; ");
    out.push({
      kind: "skipped",
      html: `<strong>${esc(skipped.length)} question${skipped.length === 1 ? " was" : "s were"} skipped</strong> because the number could not be read as a question number: ${parts}. No draft was made for ${skipped.length === 1 ? "it" : "them"}, so those marks are missing.`,
    });
  }
  const unmapped = result?.unmappedQuestions ?? [];
  if (unmapped.length) {
    out.push({
      kind: "unmapped",
      html: `<strong>Not matched to the specification:</strong> ${unmapped.map(esc).join(", ")}. They have drafts, but they will not count towards coverage.`,
    });
  }
  // How a question was marked rests on `questionType`, which is the model's own label and is
  // cross-checked by nothing: a 16-marker labelled `short` gets 16 tick boxes against wording the
  // model had to invent, which is the Critical design 7.2a exists to stop. Where the model's own
  // output contradicts its label, say so on the card instead of dropping the one signal there is.
  for (const d of result?.questionTypeDoubts ?? []) {
    const q = `Question ${esc(d.number)} (${esc(d.marksAvailable)} marks)`;
    out.push({
      kind: "question-type",
      html:
        d.kind === "bands_on_non_levels"
          ? `<strong>Check how ${q} is marked.</strong> It came back marked point by point, but with level descriptors attached as well — which it should not have if it is really a points question. Those descriptors were not used. If its mark scheme has levels, the tick list below is invented wording: reject that draft and take the answer to your teacher.`
          : `<strong>Check how ${q} is marked.</strong> It came back as a list of points, one per mark, with no level descriptors. A question this long is usually marked by levels instead. Open its mark scheme: if it has levels and not points, the tick list below is invented wording, so reject that draft and take the answer to your teacher.`,
    });
  }
  return out;
}

export const noticesHtml = (result) => captureNotices(result).map((n) => `<p class="notice ${n.kind}" role="alert">${n.html}</p>`).join("");

/**
 * The instant a paper was sat, from the Log form's date input (design 7.6: she sits timed papers
 * on paper and uploads later). Today keeps the real time of day; an earlier date becomes midday
 * UTC - full ISO as every attempt instant must be, and midday rather than midnight so the date
 * cannot slip either way across a timezone, and so a backdated paper cannot tie with an attempt
 * recorded at the start of that day.
 */
export function satAtIso(dateValue, now = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateValue ?? ""))) return now.toISOString();
  return dateValue === now.toISOString().slice(0, 10) ? now.toISOString() : `${dateValue}T12:00:00.000Z`;
}

// ---- Today -------------------------------------------------------------------------------------
const ACTION_LABELS = { learn: "Learn", retrieve: "Retrieve", drill: "Drill", paper: "Timed check" };

/**
 * What each Today action RECORDS when she says she tested herself (design 7.3's table, with
 * 7.3a's record control). Without this the queue could never change: three of the four actions
 * had no way to write an attempt at all, so `unseen` only ever moved by uploading a past paper.
 *
 * THREE actions, not four. §7.3a names exactly two conditions - `closed_untimed`, and `timed`
 * for a drill - and a `paper` card used to write `closed_timed` from a button press. Since
 * `closed_timed` is the only condition that can certify `retained`, that made the tool's own
 * promoted route from `correct` to `retained` two self-declarations: no script, no mark scheme,
 * no clock. A `paper` card therefore gets NO record button (see paperUploadHtml); its §7.3
 * action is an upload, and db/attempts.ts refuses a self-declared `closed_timed` at the boundary
 * so no client can write one whatever this view offers.
 */
export const ACTION_CONDITIONS = { learn: "closed_untimed", retrieve: "closed_untimed", drill: "timed" };
const CONDITION_WORDS = {
  closed_untimed: "closed book, no notes",
  timed: "under time",
};

/**
 * What a `paper` card offers instead of a button: the Log screen. A timed closed-book check is
 * the only evidence that can make a statement count as retained, and a button press is not one -
 * it reaches the database through an uploaded script with its mark scheme, diagnosed.
 */
export function paperUploadHtml() {
  return `<div class="record paper-upload">
  <p class="muted small">Sit this under time, closed book, on paper. A timed check is the only thing that can make a
  statement count as retained, so it cannot be recorded by pressing a button: upload the script with its mark scheme
  and the marking will record it.</p>
  <a class="to-log" href="#log">Log the paper you sat</a>
</div>`;
}

/**
 * The record control: two buttons, no score field. The condition is fixed by the action, and an
 * action with no condition of its own (a `paper`) gets the upload link rather than a button -
 * never a default condition, which is how a button press came to claim a timed paper.
 */
export function recordControlHtml(item) {
  const conditions = ACTION_CONDITIONS[item.action];
  if (!conditions) return paperUploadHtml();
  const attrs = (ok) =>
    `data-statement="${esc(item.statementId)}" data-conditions="${esc(conditions)}" data-correct="${ok ? "1" : "0"}"`;
  return `<div class="record">
  <p class="muted small">Record it as you did it: ${esc(CONDITION_WORDS[conditions])}.</p>
  <button type="button" class="record-right" ${attrs(true)}>Tested myself — got it right</button>
  <button type="button" class="record-wrong secondary" ${attrs(false)}>Tested myself — got it wrong</button>
</div>`;
}

/**
 * The time the meta line claims. `estimatedMinutes` for a `paper` is 8 (scheduler.ts
 * ESTIMATED_MINUTES, ruling R34a), which is correct as a CAPACITY SHARE - one statement's worth
 * of questions inside a sitting, so that several `paper` items can share one day instead of each
 * pushing everything else out - but it is NOT how long the task takes. Printing "about 8 min"
 * directly above "Sit this under time, closed book, on paper... upload the script with its mark
 * scheme" states a number that does not describe what is being asked, in a tool whose one claim
 * is being honest with her about numbers. So a card with no record control of its own - a
 * `paper`, or any action this view does not know - names no minutes at all.
 *
 * The budget keeps the 8: this is the view, and nothing here changes what the day holds.
 */
export function itemTimeHtml(item) {
  return ACTION_CONDITIONS[item.action]
    ? ` · about ${esc(item.estimatedMinutes)} min`
    : ` · as long as the paper takes`;
}

export function todayItemHtml(item) {
  return `<li class="item action-${esc(item.action)}" data-statement="${esc(item.statementId)}">
  <div class="row"><span class="badge">${esc(ACTION_LABELS[item.action] ?? item.action)}</span><span class="muted">${esc(item.subject)}${itemTimeHtml(item)}</span></div>
  <p class="what"><span class="code">${esc(item.code)}</span> ${esc(item.text)}</p>
  <p class="why">${esc(item.reason)}</p>
  ${item.datesUnverified ? `<p class="warn">Exam date unconfirmed: how soon this is due is a guess.</p>` : ""}
  ${recordControlHtml(item)}
</li>`;
}

export function todayHtml(today) {
  if (!today.items.length) return `<p class="empty">Nothing is due in ${esc(today.capacityMinutes)} minutes. Log a paper to give the plan something to work with.</p>`;
  return `<ul class="queue">${today.items.map(todayItemHtml).join("")}</ul>`;
}

// ---- Coverage ----------------------------------------------------------------------------------
/**
 * Entering a subject's first exam date moves its plan end by weeks. That is new information,
 * not lost progress, and must never read as a drop. `prevPlanEnd` is the plan end she last saw.
 */
export function planNote(prevPlanEnd, planEnd) {
  if (!prevPlanEnd || prevPlanEnd === planEnd) return null;
  return `The plan end moved from ${fmtDate(prevPlanEnd)} to ${fmtDate(planEnd)} because the exam-date information changed. That re-sets the target; the statements you have started are unchanged.`;
}

/** Share of a subject's statements the target may reach before a shortfall is called "behind". */
export const GRACE_FRACTION = 0.05;

/** @param {string} code @param {any} cov @param {string | null} [prevPlanEnd] */
export function coverageHtml(code, cov, prevPlanEnd = null) {
  const verifiedWord = cov.nextExam?.verified ? "date confirmed" : "date unconfirmed";
  const next = cov.nextExam
    ? `Next exam: Paper ${esc(cov.nextExam.paperNumber)} on ${fmtDate(cov.nextExam.date)} (${verifiedWord}${cov.nextExam.verified ? "" : "; your revision spacing ignores it"}).`
    : "Next exam: no upcoming date on record.";
  const planSource =
    cov.planEndSource === "default"
      ? "no exam date on record, so a default end is used"
      : `set 14 days before your earliest paper, ${cov.planEndSource === "verified" ? "date confirmed" : "date unconfirmed"}`;
  const note = planNote(prevPlanEnd, cov.planEnd);
  const counts = [
    ["unseen", cov.unseen],
    ["attempted", cov.attempted],
    ["correct", cov.correct],
    ["retained", cov.retained],
    ["decayed", cov.decayed],
  ]
    .map(([k, n]) => `<li class="state-${k}"><span>${esc(STATE_LABELS[k])}</span> <strong>${esc(n)}</strong></li>`)
    .join("");
  // A red "behind" banner on day one (target 1, done 0) says nothing true and costs her trust. While
  // the plan's target is still inside the grace margin, a shortfall reads as "just starting".
  const grace = !cov.onTrack && cov.targetByNow <= Math.ceil(GRACE_FRACTION * cov.statements);
  const verdict = cov.onTrack
    ? `<strong class="ahead">Ahead of the first-pass plan</strong>`
    : grace
      ? `<strong class="neutral">Just starting: the plan only asks for ${esc(cov.targetByNow)} so far</strong>`
      : `<strong class="behind">Behind the first-pass plan</strong>`;
  return `<section class="subject" data-subject="${esc(code)}">
  <h3>${esc(subjectName(code))} <small class="muted">${esc(code)}</small></h3>
  <p class="first-pass">First pass: ${esc(cov.started)} of ${esc(cov.statements)} statements started; the plan has ${esc(cov.targetByNow)} by now. ${verdict}.</p>
  <progress max="${esc(cov.statements)}" value="${esc(cov.started)}"></progress>
  <ul class="counts">${counts}</ul>
  <p class="plan-end">Plan: first pass finished by ${fmtDate(cov.planEnd)} (${esc(planSource)}).</p>
  <p class="next-exam">${next}</p>
  ${cov.datesUnverified ? `<p class="warn">Not every exam date for this subject is confirmed.</p>` : ""}
  ${note ? `<p class="plan-note">${esc(note)}</p>` : ""}
</section>`;
}

/** @param {Record<string, any>} coverage @param {Record<string, string>} [prevPlanEnds] */
export function coverageScreenHtml(coverage, prevPlanEnds = {}) {
  return Object.keys(coverage).sort().map((code) => coverageHtml(code, coverage[code], prevPlanEnds[code] ?? null)).join("");
}

export function calibrationHtml(bias) {
  if (!bias) {
    return `<p class="muted">No calibration figure yet: it needs at least 3 answers your teacher has marked.</p>`;
  }
  const g = Math.round(bias.meanGapPercent * 10) / 10;
  const dir = g > 0 ? `${Math.abs(g)}% above` : g < 0 ? `${Math.abs(g)}% below` : "level with";
  return `<p class="bias">Measured on flagged answers: across the ${esc(bias.sampleSize)} your teacher marked, you marked yourself ${dir} your teacher.</p>
<p class="muted small">These answers were picked because they disagreed most with the AI's reading, so this figure leans high. It is not a measure of how you mark in general.</p>`;
}

export function escalationsHtml(list) {
  if (!list.length) return `<p class="muted">Nothing to take to your teacher this fortnight.</p>`;
  const items = list
    .map(
      (e) => `<li>Answer ${esc(e.attemptId)}, ${fmtDate(e.date)}: a ${esc(e.marksAvailable)}-mark levels answer. You gave yourself ${esc(e.selfMarks)}; the ${e.otherSource === "teacher" ? "teacher" : "AI"} read ${esc(e.otherMarks)} (${esc(e.gap)} apart, you were ${esc(e.direction)}).</li>`,
    )
    .join("");
  return `<p>Take these to your teacher:</p><ol class="escalations">${items}</ol>`;
}

// ---- Teacher's marks ---------------------------------------------------------------------------
// A teacher's mark is third-party data, not her own score: the "no typed score" rule is about her
// self-marking. Without these, calibration can never reach its minimum sample. Bounded to the marks
// available, and offered only for CONFIRMED answers (the server refuses drafts too).
export function teacherMarkHtml(a) {
  const done = a.teacherMarks !== null && a.teacherMarks !== undefined;
  return `<li class="answer${a.escalated ? " escalated" : ""}" data-attempt="${esc(a.attemptId)}">
  <div>${a.escalated ? `<span class="tag">Take to your teacher</span> ` : ""}Answer ${esc(a.attemptId)}: Q${esc(a.questionNumber)}, ${esc(a.paperCode)} ${esc(a.series)} <span class="muted">(${fmtDate(a.date)}, you wrote ${esc(a.selfMarks)} of ${esc(a.marksAvailable)})</span></div>
  <label class="teacher">Teacher's mark
    <input type="number" class="teacher-mark" inputmode="numeric" min="0" max="${esc(a.marksAvailable)}" step="1" data-attempt="${esc(a.attemptId)}" value="${done ? esc(a.teacherMarks) : ""}"> of ${esc(a.marksAvailable)}</label>
  <button type="button" class="save-teacher secondary" data-attempt="${esc(a.attemptId)}">${done ? "Update" : "Save"}</button>
</li>`;
}

export function answersHtml(list) {
  if (!list.length) return `<p class="muted">No confirmed answers yet.</p>`;
  return `<p class="muted small">When your teacher marks an answer, enter their mark here. Calibration needs at least 3.</p><ul class="answers">${list.map(teacherMarkHtml).join("")}</ul>`;
}
