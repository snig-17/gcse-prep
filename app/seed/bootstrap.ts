// Production seeding. Until this was wired, nothing outside the tests called seedStatements or
// seedExamPapers, so a deployed instance had an empty spine and every capture failed with
// "unknown exam paper". Idempotent and cheap once seeded: one query of three COUNTs per request.
//
// Exam papers are inserted ONLY IF ABSENT. seedExamPapers (the upsert) would overwrite `date`
// and `verified`, so a date she had corrected and verified would silently revert to the
// search-derived one on the next seed. Correcting a seeded date is a deliberate edit (see
// docs/deploy.md), never something a deploy undoes.
import { ERROR_CATEGORIES } from "../src/marking/schema";
import { EXAM_PAPERS, J277_STATEMENTS, SCIENCE_STATEMENTS, seedErrorCategories, seedStatements } from "./seed";

export type SeedReport = { statements: number; examPapers: number };

/**
 * `refresh: false` (every request) seeds only what is EMPTY, so the steady state is one query and a
 * database holding only a handful of fixture rows is never flooded. `refresh: true` (the nightly
 * cron) re-runs the statement upsert (text and guidance) and adds any exam paper that is missing.
 */
export async function ensureSeeded(db: D1Database, opts: { refresh?: boolean } = {}): Promise<SeedReport> {
  const refresh = opts.refresh ?? false;
  const n = (await db
    .prepare("SELECT (SELECT COUNT(*) FROM spec_statement) AS s, (SELECT COUNT(*) FROM exam_paper) AS e, (SELECT COUNT(*) FROM error_category) AS c")
    .first<{ s: number; e: number; c: number }>())!;
  const report: SeedReport = { statements: 0, examPapers: 0 };

  // Upsert by (subject, code): re-running refreshes text and guidance, never duplicates.
  if (refresh || n.s === 0) {
    report.statements = await seedStatements(db, [...SCIENCE_STATEMENTS, ...J277_STATEMENTS]);
  }

  if (refresh || n.e === 0) {
    const ins = db.prepare(
      `INSERT OR IGNORE INTO exam_paper (subject, paper_code, date, session, duration_minutes, max_marks, verified)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
    );
    const res = await db.batch(
      EXAM_PAPERS.map((p) => ins.bind(p.subject, p.paperCode, p.date, p.session, p.durationMinutes, p.maxMarks, p.verified ? 1 : 0)),
    );
    report.examPapers = res.reduce((n, r) => n + r.meta.changes, 0);
  }

  // The pipeline also seeds these; doing it here keeps the table present for reads.
  if (refresh || n.c === 0) await seedErrorCategories(db);
  return report;
}
