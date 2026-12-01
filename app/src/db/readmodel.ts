// Read models behind GET /api/today and GET /api/coverage.
//
// Two rules hold for every read here:
//  1. AI drafts (origin 'ai_pending') affect nothing. Mastery is only ever written by the
//     fold, which ignores drafts, so mastery reads are clean by construction; the one place
//     this module reads attempt rows directly (error clusters) filters them explicitly.
//  2. Decay is applied AS OF NOW on read, with the same per-statement interval the fold and
//     the nightly job use (domain/papers.ts), so the API is right even before the cron runs.

import { applyDecay, type MasteryRow, type MasteryState } from "../domain/mastery";
import { decayIntervalAt, papersFor } from "../domain/papers";
import { ERROR_WINDOW_DAYS, buildQueue, type PaperDate, type QueueItem, type ScoredInput } from "../domain/scheduler";
import { listMastery, unseenRow } from "./mastery";
import { loadExamPapers } from "./papers";

const MS_PER_DAY = 86_400_000;

// ---- Planned trajectory (tunable) ----
//
// Coverage is progress against a PLAN, not against zero. Every statement needing two timed
// correct attempts is very likely unreachable before the exams, and a bar that visibly fails
// to fill would cost her trust in the tool. The plan is a first pass over every statement
// (state no longer `unseen`), rising linearly from PLAN_START to the plan's end. Securing
// statements (correct / retained) is reported alongside, with no target.

export const PLAN_START = new Date("2026-11-30T00:00:00.000Z");
/**
 * Plan length when a subject has NO exam row at all. 150 days is ~end of April 2027: a
 * stand-in for "consolidate before the May sittings", used only as a last resort.
 */
export const PLAN_DEFAULT_DAYS = 150;
/**
 * The first pass finishes this long before the subject's EARLIEST paper, leaving two weeks
 * to consolidate (retrieve, drill, timed checks) before she sits anything.
 *
 * Anchored per subject, to its earliest paper, whether or not that date is verified. This
 * is deliberate and is NOT a breach of the rule that an unverified date is never
 * authoritative: that rule guards decay intensity (domain/papers.ts), where a wrong date
 * changes her actual workload. Here an unverified date only sets a soft planning target.
 * Using it either way means verifying a date changes `planEndSource`'s label and never the
 * number, so her progress bar cannot jump when a date is confirmed.
 */
export const PLAN_END_BUFFER_DAYS = 14;
/** Daily time budget when the caller gives none. */
export const DEFAULT_CAPACITY_MINUTES = 60;

type StatementState = {
  id: number;
  subject: string;
  code: string;
  text: string;
  topicPath: string;
  row: MasteryRow; // decayed as of `now`
  papers: PaperDate[];
};

async function loadStatementStates(db: D1Database, now: Date): Promise<StatementState[]> {
  const { results: stmts } = await db
    .prepare("SELECT id, subject, code, text, topic_path, assessed_on_paper_1 AS p1 FROM spec_statement WHERE active = 1 ORDER BY id")
    .all<{ id: number; subject: string; code: string; text: string; topic_path: string; p1: number }>();
  const mastery = new Map((await listMastery(db)).map((r) => [r.statementId, r]));
  const exams = await loadExamPapers(db);
  return stmts.map((s) => {
    const papers = papersFor({ subject: s.subject, assessedOnPaper1: s.p1 === 1 }, exams);
    const stored = mastery.get(s.id) ?? unseenRow(s.id);
    return {
      id: s.id,
      subject: s.subject,
      code: s.code,
      text: s.text,
      topicPath: s.topic_path,
      row: applyDecay(stored, now, decayIntervalAt(papers, now)),
      papers,
    };
  });
}

/**
 * Recent error-category keys per statement, newest first, at most `limit` each. One query.
 *
 * TWO BOUNDS, because an unbounded "last 10 losses" made two false claims at once (a `retained`
 * statement answered correctly under timed conditions eleven days ago still read "Keeps going
 * wrong the same way (sig figs, 3 recent)"):
 *  1. TIME: only losses inside ERROR_WINDOW_DAYS count, which is the window the reason string
 *     names, so "3 in the last 21 days" is a checkable statement rather than a figure of speech.
 *  2. SUPERSESSION: a loss at or before the last attempt she got RIGHT on that statement is
 *     answered history. Any condition counts, deliberately: a cluster is not a claim about
 *     retention (which needs closed_timed and is the mastery state's job), it is a claim that she
 *     keeps making one error, and the losses that build it are counted from attempts of every
 *     condition too. An attempt where she did not make that error, after the last one where she
 *     did, falsifies the claim. It is also what lets a Drill card change the queue: the drill
 *     action records a `timed` attempt (design 7.3), which moves no mastery state by design, so a
 *     closed-book-only rule here would leave the drill card standing for the whole window however
 *     many times she did it.
 */
async function recentErrorsByStatement(db: D1Database, now: Date, limit = 10): Promise<Map<number, string[]>> {
  const since = new Date(now.getTime() - ERROR_WINDOW_DAYS * MS_PER_DAY).toISOString();
  const { results } = await db
    .prepare(
      `SELECT statement_id, key FROM (
         SELECT ml.statement_id AS statement_id, ec.key AS key,
                ROW_NUMBER() OVER (PARTITION BY ml.statement_id ORDER BY qa.date DESC, ml.id DESC) AS rn
           FROM mark_loss ml
           JOIN question_attempt qa ON qa.id = ml.question_attempt_id
           JOIN error_category ec ON ec.id = ml.error_category_id
           LEFT JOIN (
             SELECT s.statement_id AS sid, MAX(qa2.date) AS last_right
               FROM attempt_statement s JOIN question_attempt qa2 ON qa2.id = s.question_attempt_id
              WHERE s.correct = 1 AND qa2.origin <> 'ai_pending'
              GROUP BY s.statement_id
           ) r ON r.sid = ml.statement_id
          WHERE ml.statement_id IS NOT NULL AND qa.origin <> 'ai_pending'
            AND qa.date >= ?2
            AND (r.last_right IS NULL OR qa.date > r.last_right)
       ) WHERE rn <= ?1 ORDER BY statement_id, rn`,
    )
    .bind(limit, since)
    .all<{ statement_id: number; key: string }>();
  const out = new Map<number, string[]>();
  for (const r of results) {
    const list = out.get(r.statement_id) ?? [];
    list.push(r.key);
    out.set(r.statement_id, list);
  }
  return out;
}

// ---- /api/today ----

export type TodayItem = QueueItem & { subject: string; code: string; text: string; topicPath: string };
export type Today = { generatedAt: string; capacityMinutes: number; items: TodayItem[] };

export async function computeToday(db: D1Database, now: Date, capacityMinutes: number): Promise<Today> {
  const states = await loadStatementStates(db, now);
  const errors = await recentErrorsByStatement(db, now);
  const inputs: ScoredInput[] = states.map((s) => ({
    statementId: s.id,
    state: s.row.state,
    lastCorrectAt: s.row.lastCorrectAt,
    lastTimedCorrectAt: s.row.lastTimedCorrectAt,
    recentErrors: errors.get(s.id) ?? [],
    papers: s.papers,
  }));
  const byId = new Map(states.map((s) => [s.id, s]));
  const items = buildQueue(inputs, capacityMinutes, now).map((q): TodayItem => {
    const s = byId.get(q.statementId)!;
    // Spread: every QueueItem field (notably datesUnverified) passes through untouched.
    return { ...q, subject: s.subject, code: s.code, text: s.text, topicPath: s.topicPath };
  });
  return { generatedAt: now.toISOString(), capacityMinutes, items };
}

// ---- /api/coverage ----

export type SubjectCoverage = {
  statements: number;
  unseen: number;
  attempted: number;
  correct: number;
  retained: number;
  decayed: number;
  /** Statements past `unseen`: the measure the trajectory is set against. */
  started: number;
  /** Planned number started by now, and whether she has reached it. */
  targetByNow: number;
  /** Raw arithmetic (started >= target). On day one this is false (target 1, started 0): the bundled UI applies a grace margin (public/logic.js GRACE_FRACTION); other consumers must too. */
  onTrack: boolean;
  planEnd: string;
  /** Whose date anchors the plan end: the earliest paper, verified or not; `default` if no paper. */
  planEndSource: "verified" | "unverified" | "default";
  /** True when no verified exam date exists, or any is unverified. Surface it. */
  datesUnverified: boolean;
  /**
   * The subject's next paper still ahead, with its provenance. NOT the plan end: the plan end
   * is anchored on the earliest paper, verified or not, minus a buffer; the read-time decay
   * interval uses VERIFIED dates only. They can disagree, so they are separate fields and the
   * UI must never present one as the other.
   */
  nextExam: { paperNumber: number; date: string; verified: boolean } | null;
};

export async function computeCoverage(db: D1Database, now: Date): Promise<Record<string, SubjectCoverage>> {
  const states = await loadStatementStates(db, now);
  const exams = await loadExamPapers(db);
  const out: Record<string, SubjectCoverage> = {};
  for (const subject of [...new Set(states.map((s) => s.subject))].sort()) {
    const mine = states.filter((s) => s.subject === subject);
    const count = (st: MasteryState) => mine.filter((s) => s.row.state === st).length;
    const started = mine.filter((s) => s.row.state !== "unseen").length;

    const own = exams.filter((e) => e.subject === subject);
    const earliest = own.length ? own.reduce((a, b) => (b.date.getTime() < a.date.getTime() ? b : a)) : null;
    const planEnd =
      earliest === null
        ? PLAN_START.getTime() + PLAN_DEFAULT_DAYS * MS_PER_DAY
        : earliest.date.getTime() - PLAN_END_BUFFER_DAYS * MS_PER_DAY;
    const planEndSource: SubjectCoverage["planEndSource"] =
      earliest === null ? "default" : earliest.verified ? "verified" : "unverified";
    const span = planEnd - PLAN_START.getTime();
    const fraction = span > 0 ? Math.min(1, Math.max(0, (now.getTime() - PLAN_START.getTime()) / span)) : 1;
    const targetByNow = Math.round(mine.length * fraction);

    const ahead = own.filter((e) => e.date.getTime() > now.getTime());
    const next = ahead.length ? ahead.reduce((a, b) => (b.date.getTime() < a.date.getTime() ? b : a)) : null;

    out[subject] = {
      statements: mine.length,
      unseen: count("unseen"),
      attempted: count("attempted"),
      correct: count("correct"),
      retained: count("retained"),
      decayed: count("decayed"),
      started,
      targetByNow,
      onTrack: started >= targetByNow,
      planEnd: new Date(planEnd).toISOString(),
      planEndSource,
      // True whenever no verified date exists (zero rows included) or any date is unverified.
      datesUnverified: !own.some((e) => e.verified) || own.some((e) => !e.verified),
      nextExam: next ? { paperNumber: next.paperNumber, date: next.date.toISOString(), verified: next.verified } : null,
    };
  }
  return out;
}
