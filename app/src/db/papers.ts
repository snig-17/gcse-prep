import { paperNumberOf, type SubjectPaper } from "../domain/papers";

/** Every exam_paper row, mapped to the domain shape. `verified` is carried, never assumed. */
export async function loadExamPapers(db: D1Database): Promise<SubjectPaper[]> {
  const { results } = await db
    .prepare("SELECT subject, paper_code, date, verified FROM exam_paper")
    .all<{ subject: string; paper_code: string; date: string; verified: number }>();
  return results.map((e) => ({
    subject: e.subject,
    paperNumber: paperNumberOf(e.paper_code),
    date: new Date(e.date),
    verified: e.verified === 1,
  }));
}
