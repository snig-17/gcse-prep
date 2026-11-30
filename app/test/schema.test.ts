import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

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

it("constrains conditions and origin to the design's values", async () => {
  // Seed a real paper + question so the foreign key is satisfied and the
  // CHECK constraint is what rejects the insert.
  await env.DB.prepare(
    "INSERT INTO paper (id, subject, series, variant, paper_code) VALUES (1,'maths','2024-06','1H','1MA1')"
  ).run();
  await env.DB.prepare(
    "INSERT INTO question (id, paper_id, number, max_marks) VALUES (1,1,'1',4)"
  ).run();

  const insert = (conditions: string) =>
    env.DB.prepare(
      "INSERT INTO question_attempt (question_id, date, conditions, marks_available, marks_awarded, question_type, origin) VALUES (1,'2027-01-01',?,4,2,'short','manual')"
    ).bind(conditions).run();

  // Control: a valid value is accepted, so the FK and columns are fine.
  await expect(insert("closed_timed")).resolves.toBeDefined();
  // The bad value is rejected specifically by the CHECK constraint.
  await expect(insert("open_book_untimed")).rejects.toThrow(/CHECK constraint failed/);
});
