import { Hono } from "hono";
import { ReadingError, calibrationBias, escalationList, recordReading } from "../domain/calibration";

export const calibration = new Hono<{ Bindings: { DB: D1Database } }>();

const DEFAULT_WINDOW_DAYS = 90;
const DEFAULT_ESCALATIONS = 3;
const MAX_ESCALATIONS = 5;

// Null (not zero) until there are enough teacher-marked answers to measure anything.
calibration.get("/api/calibration", async (c) => {
  const since = new Date(Date.now() - DEFAULT_WINDOW_DAYS * 86_400_000);
  return c.json({ bias: await calibrationBias(c.env.DB, since) });
});

// Capped, levels-marked only. The client may ask for fewer or slightly more, never an open list.
calibration.get("/api/escalations", async (c) => {
  const asked = Number(c.req.query("limit") ?? DEFAULT_ESCALATIONS);
  const limit = Number.isInteger(asked) && asked >= 1 ? Math.min(asked, MAX_ESCALATIONS) : DEFAULT_ESCALATIONS;
  return c.json({ escalations: await escalationList(c.env.DB, new Date(), limit) });
});

// A teacher's mark, entered by the student. Only the teacher source is accepted over HTTP:
// `self` is written when she logs/confirms an attempt, `ai` when she confirms a draft.
calibration.post("/api/attempts/:id/teacher-reading", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "invalid id" }, 400);
  let body: { marks?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid JSON" }, 400);
  }
  try {
    await recordReading(c.env.DB, id, "teacher", body.marks as number);
    return c.json({ ok: true }, 201);
  } catch (e) {
    if (e instanceof ReadingError) return c.json({ error: e.message }, 400);
    throw e;
  }
});

// Confirmed answers, newest first, so she can enter what her teacher gave. Drafts are excluded:
// a reading on an unconfirmed draft is refused anyway (recordReading).
calibration.get("/api/answers", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT qa.id, qa.date, q.number, p.paper_code, p.series, qa.marks_available AS avail, qa.question_type AS type,
            (SELECT marks FROM mark_reading WHERE question_attempt_id = qa.id AND source = 'self') AS self,
            (SELECT marks FROM mark_reading WHERE question_attempt_id = qa.id AND source = 'teacher') AS teacher
       FROM question_attempt qa JOIN question q ON q.id = qa.question_id JOIN paper p ON p.id = q.paper_id
      WHERE qa.origin <> 'ai_pending' ORDER BY qa.date DESC, qa.id DESC LIMIT 30`,
  ).all<Record<string, any>>();
  return c.json(
    results.map((r) => ({
      attemptId: r.id, date: r.date, questionNumber: r.number, paperCode: r.paper_code, series: r.series,
      marksAvailable: r.avail, questionType: r.type, selfMarks: r.self, teacherMarks: r.teacher,
    })),
  );
});
