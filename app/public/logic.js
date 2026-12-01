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
 * The confirm payload for a draft, from her ticks. It ALWAYS supplies both `losses` and
 * `statements`: sending `losses: []` alone would leave every statement incorrect (the draft's
 * own statement results are kept when `statements` is omitted), so restoring a statement needs
 * both. Losses are trimmed to the marks she lost; a statement is incorrect only if a kept loss
 * names it. When marks were lost but no loss names a statement we cannot say which one, so none
 * is credited (the same rule the capture pipeline applies to its own drafts).
 */
export function buildConfirmEdits(draft, ticks) {
  if (!Array.isArray(ticks) || ticks.length !== draft.marksAvailable) {
    throw new Error("one tick per mark point is required");
  }
  const marksAwarded = scoreFromTicks(ticks);
  const lost = draft.marksAvailable - marksAwarded;
  const losses = (draft.losses ?? []).slice(0, lost).map((l) => ({ statementId: l.statementId, errorCategory: l.errorCategory }));
  const lossIds = new Set(losses.map((l) => l.statementId));
  const unattributed = lost > 0 && losses.length === 0;
  const statements = (draft.statements ?? []).map((s) => ({
    statementId: s.statementId,
    correct: !unattributed && !lossIds.has(s.statementId),
  }));
  return { marksAwarded, losses, statements };
}

/** One card per pending draft. `labels` maps statementId -> { code, text }. No score input exists here. */
/** @param {any} draft @param {Record<string, any>} [labels] */
export function draftCardHtml(draft, labels = {}) {
  const lost = (draft.losses ?? [])
    .map((l) => {
      const st = labels[l.statementId];
      const what = st ? `${esc(st.code)} ${esc(st.text)}` : `statement ${esc(l.statementId)}`;
      return `<li>${what} <span class="tag">${esc(humanise(l.errorCategory))}</span></li>`;
    })
    .join("");
  const points = Array.from({ length: draft.marksAvailable }, (_, i) =>
    `<label class="point"><input type="checkbox" class="tick" data-draft="${esc(draft.id)}" data-i="${i}"> <span>Mark point ${i + 1}</span></label>`,
  ).join("");
  return `<article class="draft" data-draft="${esc(draft.id)}" data-marks="${esc(draft.marksAvailable)}">
  <header><h3>Question ${esc(draft.questionNumber)}</h3><span class="muted">${esc(draft.marksAvailable)} marks</span></header>
  <p class="hint">Tick each mark point in the mark scheme that your answer actually made. The score is worked out from your ticks.</p>
  <div class="points">${points}</div>
  <p class="computed" aria-live="polite">You wrote <strong class="written">0</strong> of ${esc(draft.marksAvailable)} points</p>
  ${lost ? `<details><summary>Where the AI thinks marks went</summary><ul class="losses">${lost}</ul></details>` : ""}
  <p class="muted small">AI's draft reading: ${esc(draft.marksAwarded)} of ${esc(draft.marksAvailable)}</p>
  <div class="actions"><button type="button" class="confirm" data-draft="${esc(draft.id)}">Confirm</button>
  <button type="button" class="reject secondary" data-draft="${esc(draft.id)}">Reject draft</button></div>
</article>`;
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
  return out;
}

export const noticesHtml = (result) => captureNotices(result).map((n) => `<p class="notice ${n.kind}" role="alert">${n.html}</p>`).join("");

// ---- Today -------------------------------------------------------------------------------------
const ACTION_LABELS = { learn: "Learn", retrieve: "Retrieve", drill: "Drill", paper: "Timed check" };

export function todayItemHtml(item) {
  return `<li class="item action-${esc(item.action)}">
  <div class="row"><span class="badge">${esc(ACTION_LABELS[item.action] ?? item.action)}</span><span class="muted">${esc(item.subject)} · about ${esc(item.estimatedMinutes)} min</span></div>
  <p class="what"><span class="code">${esc(item.code)}</span> ${esc(item.text)}</p>
  <p class="why">${esc(item.reason)}</p>
  ${item.datesUnverified ? `<p class="warn">Exam date unconfirmed: how soon this is due is a guess.</p>` : ""}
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
  return `<section class="subject" data-subject="${esc(code)}">
  <h3>${esc(subjectName(code))} <small class="muted">${esc(code)}</small></h3>
  <p class="first-pass">First pass: ${esc(cov.started)} of ${esc(cov.statements)} statements started; the plan has ${esc(cov.targetByNow)} by now. <strong class="${cov.onTrack ? "ahead" : "behind"}">${cov.onTrack ? "Ahead of the first-pass plan" : "Behind the first-pass plan"}</strong>.</p>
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
      (e) => `<li>${fmtDate(e.date)}: a ${esc(e.marksAvailable)}-mark levels answer. You gave yourself ${esc(e.selfMarks)}; the ${e.otherSource === "teacher" ? "teacher" : "AI"} read ${esc(e.otherMarks)} (${esc(e.gap)} apart, you were ${esc(e.direction)}).</li>`,
    )
    .join("");
  return `<p>Take these to your teacher:</p><ol class="escalations">${items}</ol>`;
}
