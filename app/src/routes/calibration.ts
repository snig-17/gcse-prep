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
