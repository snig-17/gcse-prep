// Which exam papers bear on a statement, and the decay interval derived from them.
//
// ONE derivation, three callers: the attempt fold (db/attempts.ts), the nightly decay job
// (db/decay.ts) and the read APIs (db/readmodel.ts). They must agree, or a statement the
// fold calls fresh is decayed by the cron (or the reverse). Keeping the derivation here, in
// one place, is what stops them drifting. Callers differ only in WHEN they evaluate it:
// the fold at each attempt's date, the cron and the APIs at "now".

import { assessingPapers, daysToExamFor, type PaperDate } from "./scheduler";
import { intervalDays } from "./spacing";

/**
 * Subjects where Paper 2 assesses ALL content (the Pearson sciences). Everything else splits
 * by paper (J277).
 */
export const PAPER2_ASSESSES_ALL: ReadonlySet<string> = new Set(["4BI1", "4CH1", "4PH1"]);

/** Paper number from an exam_paper.paper_code: J277/01 -> 1, 4BI1/2B -> 2, 0992/22 -> 2. */
export function paperNumberOf(paperCode: string): number {
  const m = /\/0*(\d)/.exec(paperCode);
  return m ? Number(m[1]) : 1;
}

export type SubjectPaper = { subject: string } & PaperDate;

/**
 * The papers that assess this statement: only its OWN subject's papers, resolved through
 * assessingPapers. Never every paper in the table (a Physics statement must not decay
 * against a Computer Science date).
 */
export function papersFor(
  st: { subject: string; assessedOnPaper1: boolean },
  exams: SubjectPaper[],
): PaperDate[] {
  return assessingPapers(
    { assessedOnPaper1: st.assessedOnPaper1, paper2AssessesAll: PAPER2_ASSESSES_ALL.has(st.subject) },
    exams.filter((e) => e.subject === st.subject),
  );
}

/** Decay interval (days) for a statement whose assessing papers are `papers`, as of `at`. */
export function decayIntervalAt(papers: PaperDate[], at: Date): number {
  return intervalDays(daysToExamFor(papers, at));
}
