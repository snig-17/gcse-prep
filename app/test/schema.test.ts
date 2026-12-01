import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

it("creates every table the design requires", async () => {
  const { results } = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
  ).all<{ name: string }>();
  const names = results.map((r) => r.name);
  expect(names).toEqual(
    expect.arrayContaining([
      "capture", "error_category", "exam_paper", "mark_loss", "mark_reading",
      "mastery", "paper", "question", "question_attempt", "spec_statement",
    ])
  );
});

// Each case inserts a row that is valid in every respect except one column,
// so a rejection can only come from that column's CHECK constraint.
const validAttempt = `INSERT OR IGNORE INTO question_attempt (id, question_id, date, conditions, marks_available, marks_awarded, question_type, origin)
  VALUES (1,1,'2027-01-01','closed_timed',4,2,'short','manual')`;

const cases: { name: string; ok: string; bad: string }[] = [
  {
    name: "question_attempt.conditions",
    ok: "INSERT INTO question_attempt (question_id, date, conditions, marks_available, marks_awarded, question_type, origin) VALUES (1,'2027-01-01','open',4,2,'short','manual')",
    bad: "INSERT INTO question_attempt (question_id, date, conditions, marks_available, marks_awarded, question_type, origin) VALUES (1,'2027-01-01','open_book_untimed',4,2,'short','manual')",
  },
  {
    name: "question_attempt.origin",
    ok: "INSERT INTO question_attempt (question_id, date, conditions, marks_available, marks_awarded, question_type, origin) VALUES (1,'2027-01-01','open',4,2,'short','ai_pending')",
    bad: "INSERT INTO question_attempt (question_id, date, conditions, marks_available, marks_awarded, question_type, origin) VALUES (1,'2027-01-01','open',4,2,'short','ai_unconfirmed')",
  },
  {
    name: "question_attempt.question_type",
    ok: "INSERT INTO question_attempt (question_id, date, conditions, marks_available, marks_awarded, question_type, origin) VALUES (1,'2027-01-01','open',4,2,'extended_levels','manual')",
    bad: "INSERT INTO question_attempt (question_id, date, conditions, marks_available, marks_awarded, question_type, origin) VALUES (1,'2027-01-01','open',4,2,'essay','manual')",
  },
  {
    name: "mark_reading.source",
    ok: "INSERT INTO mark_reading (question_attempt_id, source, marks) VALUES (1,'teacher',2)",
    bad: "INSERT INTO mark_reading (question_attempt_id, source, marks) VALUES (1,'parent',2)",
  },
  {
    name: "mastery.state",
    ok: "INSERT INTO mastery (statement_id, state, updated_at) VALUES (1,'retained','2027-01-01')",
    bad: "INSERT INTO mastery (statement_id, state, updated_at) VALUES (1,'mastered','2027-01-01')",
  },
];

describe("CHECK constraints enforce the design's enumerations", () => {
  beforeEach(async () => {
    // Real parent rows (idempotent, since storage is shared across tests) so foreign keys are satisfied and CHECK is the only
    // possible reason for a rejection.
    await env.DB.batch([
      env.DB.prepare("INSERT OR IGNORE INTO paper (id, subject, series, variant, paper_code) VALUES (1,'maths','2024-06','1H','1MA1')"),
      env.DB.prepare("INSERT OR IGNORE INTO question (id, paper_id, number, max_marks) VALUES (1,1,'1',4)"),
      env.DB.prepare(validAttempt),
      env.DB.prepare("INSERT OR IGNORE INTO spec_statement (id, subject, code, text, topic_path) VALUES (1,'maths','N1','x','number')"),
    ]);
  });

  it.each(cases)("$name accepts a valid value and rejects an invalid one", async ({ ok, bad }) => {
    await expect(env.DB.prepare(ok).run()).resolves.toBeDefined();
    await expect(env.DB.prepare(bad).run()).rejects.toThrow(/CHECK constraint failed/);
  });
});
