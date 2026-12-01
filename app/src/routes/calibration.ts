import { Hono } from "hono";
import { SELF_TEST_SERIES } from "../db/attempts";
import { ReadingError, calibrationBias, escalationList, recordReading } from "../domain/calibration";

export const calibration = new Hono<{ Bindings: { DB: D1Database } }>();

const DEFAULT_WINDOW_DAYS = 90;
const DEFAULT_ESCALATIONS = 3;
export const MAX_ESCALATIONS = 5;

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

// Confirmed answers, so she can enter what her teacher gave. Drafts are excluded: a reading on an
// unconfirmed draft is refused anyway (recordReading).
//
// EVERY ESCALATED ANSWER COMES FIRST, whatever its age. This page used to be LIMIT 30 by recency
// alone, while the escalation list reaches back 14 days: one real paper is 20-40 questions, so the
// answer layer 4 told her to take to her teacher had fallen off this page before she could enter
// the mark - and a teacher reading is the ONLY input to the bias figure, so layer 3 could never
// reach its sample of 3 while layer 4 kept issuing instructions that led nowhere.
//
// Self-test attempts (Today's record control) are left out: they are one-mark checks with no mark
// scheme, nothing a teacher would mark, and dozens of them would push real answers off the page.
const ANSWER_COLUMNS = `qa.id, qa.date, q.number, p.paper_code, p.series, qa.marks_available AS avail, qa.question_type AS type,
            (SELECT marks FROM mark_reading WHERE question_attempt_id = qa.id AND source = 'self') AS self,
            (SELECT marks FROM mark_reading WHERE question_attempt_id = qa.id AND source = 'teacher') AS teacher`;
const ANSWER_FROM = `FROM question_attempt qa JOIN question q ON q.id = qa.question_id JOIN paper p ON p.id = q.paper_id
      WHERE qa.origin <> 'ai_pending' AND p.series <> '${SELF_TEST_SERIES}'`;
export const ANSWERS_RECENT_LIMIT = 30;

calibration.get("/api/answers", async (c) => {
  const db = c.env.DB;
  const escalated = (await escalationList(db, new Date(), MAX_ESCALATIONS)).map((e) => e.attemptId);
  const recent = await db
    .prepare(`SELECT ${ANSWER_COLUMNS} ${ANSWER_FROM} ORDER BY qa.date DESC, qa.id DESC LIMIT ?`)
    .bind(ANSWERS_RECENT_LIMIT)
    .all<Record<string, any>>();
  const flagged = escalated.length
    ? await db
        .prepare(`SELECT ${ANSWER_COLUMNS} ${ANSWER_FROM} AND qa.id IN (${escalated.map(() => "?").join(",")})`)
        .bind(...escalated)
        .all<Record<string, any>>()
    : { results: [] as Record<string, any>[] };
  // Escalated first, in the escalation list's own order, then the recency page minus duplicates.
  const byId = new Map(flagged.results.map((r) => [r.id as number, r]));
  const rows = [
    ...escalated.map((id) => byId.get(id)).filter((r): r is Record<string, any> => r !== undefined),
    ...recent.results.filter((r) => !byId.has(r.id)),
  ];
  return c.json(
    rows.map((r) => ({
      attemptId: r.id, date: r.date, questionNumber: r.number, paperCode: r.paper_code, series: r.series,
      marksAvailable: r.avail, questionType: r.type, selfMarks: r.self, teacherMarks: r.teacher,
      escalated: byId.has(r.id),
    })),
  );
});
