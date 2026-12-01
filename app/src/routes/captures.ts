// What the UI needs around the capture pipeline: the papers she can pick, minting an upload
// URL from the page, listing uploads still to be marked, and running the diagnosis.
//
// AUTH: none of these routes carries its own check. They rely on Cloudflare Access covering
// EVERY route (docs/deploy.md, a required and verified step). In particular
// POST /api/log/upload-url has NO bearer: it exists only because the page is already behind
// Access, and it must never be excluded from Access (the Shortcut's /api/upload-url is the
// route that has a bearer for that purpose).
import { Hono } from "hono";
import { ValidationError, type AttemptInput } from "../db/attempts";
import { DiagnosisError } from "../marking/claude";
import { CaptureError, processCapture, type CaptureEnv } from "./capture";
import { issueUploadUrl, type UploadEnv } from "./upload";

type Env = CaptureEnv & UploadEnv;
export const captures = new Hono<{ Bindings: Env }>();

// Mark scheme text is the one large free-text input. Bounded so a paste of a whole textbook cannot become a request.
export const MAX_MARK_SCHEME_CHARS = 200_000;
const CONDITIONS: AttemptInput["conditions"][] = ["closed_timed", "closed_untimed", "timed", "open"];
// Same shape db/attempts.ts enforces: date-only collapses a whole day to one instant, and an
// offsetless string is parsed in whatever zone the runtime happens to have.
const FULL_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
/** Enough slack for a clock a few hours off, not enough to log next week's paper. */
const FUTURE_SLACK_MS = 12 * 60 * 60 * 1000;

// Papers she can pick when logging: only subjects that have a statement spine (a paper with no spine
// cannot be diagnosed). Dates are deliberately not returned: the picker needs identity and size only.
captures.get("/api/papers", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT subject, paper_code, max_marks FROM exam_paper
      WHERE subject IN (SELECT DISTINCT subject FROM spec_statement WHERE active = 1) ORDER BY subject, paper_code`,
  ).all<{
    subject: string;
    paper_code: string;
    max_marks: number;
  }>();
  return c.json(results.map((r) => ({ subject: r.subject, paperCode: r.paper_code, maxMarks: r.max_marks })));
});

// Uploads that have not produced drafts yet (never marked, failed, or stuck processing).
captures.get("/api/captures", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, subject, uploaded_at, status FROM capture WHERE status <> 'drafted' ORDER BY id DESC LIMIT 20",
  ).all<{ id: number; subject: string; uploaded_at: string; status: string }>();
  return c.json(results.map((r) => ({ id: r.id, subject: r.subject, uploadedAt: r.uploaded_at, status: r.status })));
});

// The page's upload mint. Same signed URL as the Shortcut's, minus the bearer (see AUTH above).
captures.post("/api/log/upload-url", async (c) => {
  const body = await c.req.json<{ subject?: string }>().catch(() => ({} as { subject?: string }));
  try {
    return c.json(await issueUploadUrl(c.env, body.subject ?? "", new URL(c.req.url).origin));
  } catch {
    return c.json({ error: "invalid subject" }, 400);
  }
});

// Run the diagnosis for one upload. Synchronous: the result carries what she must see before
// confirming (marks that did not add up, questions that were skipped).
//
// Errors are mapped, never forwarded. A DiagnosisError message can embed unbounded text the
// model supplied (and runs before the question-number guard), and the SDK's own errors can
// carry a provider response body, so neither is returned to the client or written to the log.
captures.post("/api/captures/:id/process", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "invalid id" }, 400);
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!body || typeof body !== "object") return c.json({ error: "invalid JSON" }, 400);
  const { paperCode, series, markSchemeText, conditions, satAt } = body;
  if (typeof paperCode !== "string" || !paperCode) return c.json({ error: "paperCode required" }, 400);
  if (typeof series !== "string" || !/^[0-9A-Za-z -]{1,16}$/.test(series)) return c.json({ error: "series required, e.g. 2024-06" }, 400);
  if (typeof markSchemeText !== "string" || !markSchemeText.trim()) return c.json({ error: "markSchemeText required" }, 400);
  if (markSchemeText.length > MAX_MARK_SCHEME_CHARS) return c.json({ error: `markSchemeText over ${MAX_MARK_SCHEME_CHARS} characters` }, 413);
  if (conditions !== undefined && !CONDITIONS.includes(conditions as any)) return c.json({ error: "invalid conditions" }, 400);
  // When she sat it (design 7.6: timed papers are sat on paper and uploaded later). Full ISO with
  // time of day and zone, as every attempt instant must be, and never in the future.
  if (satAt !== undefined) {
    if (typeof satAt !== "string" || !FULL_ISO.test(satAt) || Number.isNaN(Date.parse(satAt))) {
      return c.json({ error: "satAt must be a full ISO timestamp with time of day and timezone, e.g. 2027-03-01T12:00:00Z" }, 400);
    }
    if (Date.parse(satAt) > Date.now() + FUTURE_SLACK_MS) return c.json({ error: "satAt is in the future: you cannot log a paper you have not sat" }, 400);
  }

  try {
    const result = await processCapture(c.env, id, {
      paperCode,
      series,
      markSchemeText,
      conditions: conditions as AttemptInput["conditions"] | undefined,
      satAt: satAt as string | undefined,
    });
    return c.json(result);
  } catch (e) {
    const [payload, status] = mapProcessError(e, id);
    return c.json(payload, status);
  }
});

function mapProcessError(e: unknown, id: number): [{ error: string; code: string }, 400 | 409 | 500 | 502] {
  // Only fixed strings are logged: the class and the capture id.
  if (e instanceof ValidationError) {
    console.error(`capture ${id}: validation rejected`);
    return [{ error: "This upload could not be marked: the paper or question data was rejected. Check the paper you picked.", code: "validation" }, 400];
  }
  if (e instanceof CaptureError) {
    console.error(`capture ${id}: capture error`);
    return [{ error: "This upload could not be marked (already marked or in progress, or the file is unusable). Try again in a few minutes.", code: "capture" }, 409];
  }
  if (e instanceof DiagnosisError || e instanceof AggregateError) {
    console.error(`capture ${id}: diagnosis failed`);
    return [{ error: "The marking service could not read this paper. The upload is kept; try again.", code: "diagnosis_failed" }, 502];
  }
  console.error(`capture ${id}: unexpected failure`);
  return [{ error: "Something went wrong while marking. The upload is kept; try again.", code: "internal" }, 500];
}

// Statement labels for the confirmation cards. Ids only in, code and text out; capped.
captures.get("/api/statements", async (c) => {
  const ids = (c.req.query("ids") ?? "")
    .split(",")
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0)
    .slice(0, 200);
  if (!ids.length) return c.json([]);
  const { results } = await c.env.DB.prepare(
    `SELECT id, subject, code, text FROM spec_statement WHERE id IN (${ids.map(() => "?").join(",")})`,
  )
    .bind(...ids)
    .all<{ id: number; subject: string; code: string; text: string }>();
  return c.json(results);
});
