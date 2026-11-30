// Persistence mapping for the mastery row. snake_case columns <-> camelCase MasteryRow.
//
// THIS FILE IS A SAFETY BOUNDARY. last_attempt_at and last_failure_at were added by later
// migrations (0005, 0006) and the state machine's gate depends on them: a mapping that
// drops either one reads them back as null, which silently re-opens the bug where a
// statement she got WRONG is certified as exam-ready. The round-trip test in
// test/attempts.test.ts is keyed to `keyof MasteryRow` so a new field cannot be forgotten.

import type { MasteryRow, MasteryState } from "../domain/mastery";

type MasteryDbRow = {
  statement_id: number;
  state: MasteryState;
  last_correct_at: string | null;
  last_timed_correct_at: string | null;
  last_attempt_at: string | null;
  last_failure_at: string | null;
  updated_at: string;
};

export const MASTERY_COLUMNS =
  "statement_id, state, last_correct_at, last_timed_correct_at, last_attempt_at, last_failure_at, updated_at";

export function fromDb(r: MasteryDbRow): MasteryRow {
  return {
    statementId: r.statement_id,
    state: r.state,
    lastCorrectAt: r.last_correct_at,
    lastTimedCorrectAt: r.last_timed_correct_at,
    lastAttemptAt: r.last_attempt_at,
    lastFailureAt: r.last_failure_at,
    updatedAt: r.updated_at,
  };
}

/** What a statement with no mastery row yet looks like. updatedAt is a sentinel that any real instant supersedes. */
export function unseenRow(statementId: number): MasteryRow {
  return {
    statementId,
    state: "unseen",
    lastCorrectAt: null,
    lastTimedCorrectAt: null,
    lastAttemptAt: null,
    lastFailureAt: null,
    updatedAt: "1970-01-01T00:00:00.000Z",
  };
}

export async function getMastery(db: D1Database, statementId: number): Promise<MasteryRow> {
  const r = await db
    .prepare(`SELECT ${MASTERY_COLUMNS} FROM mastery WHERE statement_id = ?`)
    .bind(statementId)
    .first<MasteryDbRow>();
  return r ? fromDb(r) : unseenRow(statementId);
}

export async function listMastery(db: D1Database): Promise<MasteryRow[]> {
  const { results } = await db.prepare(`SELECT ${MASTERY_COLUMNS} FROM mastery ORDER BY statement_id`).all<MasteryDbRow>();
  return results.map(fromDb);
}

/** Prepared upsert writing EVERY column of the row. */
export function saveMasteryStatement(db: D1Database, row: MasteryRow): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO mastery (${MASTERY_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(statement_id) DO UPDATE SET
         state = excluded.state,
         last_correct_at = excluded.last_correct_at,
         last_timed_correct_at = excluded.last_timed_correct_at,
         last_attempt_at = excluded.last_attempt_at,
         last_failure_at = excluded.last_failure_at,
         updated_at = excluded.updated_at`,
    )
    .bind(
      row.statementId,
      row.state,
      row.lastCorrectAt,
      row.lastTimedCorrectAt,
      row.lastAttemptAt,
      row.lastFailureAt,
      row.updatedAt,
    );
}

export async function saveMastery(db: D1Database, row: MasteryRow): Promise<void> {
  await saveMasteryStatement(db, row).run();
}
