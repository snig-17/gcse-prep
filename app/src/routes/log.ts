import { Hono } from "hono";
import {
  ValidationError,
  confirmAttempt,
  listPending,
  rejectAttempt,
  recordAttempt,
  type AttemptInput,
} from "../db/attempts";

type Env = { DB: D1Database };

export const log = new Hono<{ Bindings: Env }>();

const fail = (c: any, e: unknown) =>
  e instanceof ValidationError ? c.json({ error: e.message }, 400) : Promise.reject(e);

// The student's own logging. Origin is forced to "manual" here: nothing a client sends can
// create a confirmed or pending row through this endpoint.
log.post("/api/attempts", async (c) => {
  let body: Partial<AttemptInput>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid JSON" }, 400);
  }
  try {
    const id = await recordAttempt(c.env.DB, { ...(body as AttemptInput), origin: "manual" });
    return c.json({ id }, 201);
  } catch (e) {
    return fail(c, e);
  }
});

// The confirmation queue. Pending drafts only; the Log screen consumes this.
log.get("/api/pending", async (c) => c.json(await listPending(c.env.DB)));

// Confirming is the student's act. Body: { edits?: Partial<AttemptInput> }.
log.post("/api/pending/:id/confirm", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "invalid id" }, 400);
  let body: { edits?: Partial<AttemptInput> } = {};
  try {
    body = (await c.req.json().catch(() => ({}))) ?? {};
  } catch {
    body = {};
  }
  try {
    await confirmAttempt(c.env.DB, id, body.edits ?? {});
    return c.json({ ok: true });
  } catch (e) {
    return fail(c, e);
  }
});

// Rejecting a bad AI draft is the student's act too. Only a pending draft can be rejected.
log.post("/api/pending/:id/reject", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "invalid id" }, 400);
  try {
    await rejectAttempt(c.env.DB, id);
    return c.json({ ok: true });
  } catch (e) {
    return fail(c, e);
  }
});

// What she must be told about each capture that still has drafts waiting: marks that did not add up,
// skipped question numbers, unmapped questions. Stored at process time (counts and shapes, never text),
// so a tab that was backgrounded mid-marking still shows them when the drafts reload.
log.get("/api/pending/notices", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, result_json FROM capture c
      WHERE status = 'drafted' AND result_json IS NOT NULL
        AND EXISTS (SELECT 1 FROM question_attempt WHERE capture_id = c.id AND origin = 'ai_pending')
      ORDER BY id`,
  ).all<{ id: number; result_json: string }>();
  return c.json(results.map((r) => ({ captureId: r.id, ...JSON.parse(r.result_json) })));
});
