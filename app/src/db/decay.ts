import { applyDecay, type MasteryRow } from "../domain/mastery";
import { decayIntervalAt, papersFor } from "../domain/papers";
import { MASTERY_COLUMNS, fromDb } from "./mastery";
import { loadExamPapers } from "./papers";

const BATCH = 50;

/**
 * Persist decay as of `now`, per statement. The interval is derived exactly as the attempt
 * fold derives it (domain/papers.ts: the statement's OWN subject's assessing papers, through
 * daysToExamFor, so unverified dates fall back to the default); only the evaluation instant
 * differs (now, not an attempt's date).
 *
 * Writes only state and updated_at, and only for rows whose state moved. last_attempt_at and
 * last_failure_at are never touched: decay is a clock event, not an attempt.
 */
export async function decayAll(db: D1Database, now: Date): Promise<number> {
  const exams = await loadExamPapers(db);
  const { results } = await db
    .prepare(
      `SELECT ${MASTERY_COLUMNS.split(", ").map((c) => `m.${c}`).join(", ")}, s.subject AS subject, s.assessed_on_paper_1 AS p1
         FROM mastery m LEFT JOIN spec_statement s ON s.id = m.statement_id
        WHERE m.state IN ('correct','retained')`,
    )
    .all<Parameters<typeof fromDb>[0] & { subject: string | null; p1: number | null }>();
  const stmts: D1PreparedStatement[] = [];
  for (const r of results) {
    const before: MasteryRow = fromDb(r);
    const papers = r.subject === null ? [] : papersFor({ subject: r.subject, assessedOnPaper1: r.p1 === 1 }, exams);
    const after = applyDecay(before, now, decayIntervalAt(papers, now));
    if (after.state !== before.state) {
      stmts.push(
        // Guarded on EVERY field the decision read (state, both anchors) plus the attempt
        // fields and updated_at. updated_at alone is not enough: a fold's updated_at is
        // laterIso(stored, attemptDate), so a backdated (late-logged) fold changes state
        // without moving it, and would be silently overwritten by our stale `decayed`.
        // `IS` so NULL anchors compare equal.
        db
          .prepare(
            `UPDATE mastery SET state = ?, updated_at = ?
              WHERE statement_id = ? AND state IS ? AND last_correct_at IS ? AND last_timed_correct_at IS ?
                AND last_attempt_at IS ? AND last_failure_at IS ? AND updated_at IS ?`,
          )
          .bind(
            after.state, after.updatedAt, after.statementId,
            before.state, before.lastCorrectAt, before.lastTimedCorrectAt,
            before.lastAttemptAt, before.lastFailureAt, before.updatedAt,
          ),
      );
    }
  }
  for (let i = 0; i < stmts.length; i += BATCH) await db.batch(stmts.slice(i, i + BATCH));
  return stmts.length;
}
