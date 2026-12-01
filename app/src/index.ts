import { Hono } from "hono";
import { ensureSeeded } from "../seed/bootstrap";
import { runScheduled } from "./cron";
import { calibration } from "./routes/calibration";
import { captures } from "./routes/captures";
import { coverage } from "./routes/coverage";
import { log } from "./routes/log";
import { today } from "./routes/today";
import { upload } from "./routes/upload";

export type Bindings = {
  DB: D1Database;
  SCRIPTS: R2Bucket;
  UPLOAD_SIGNING_KEY: string;
  UPLOAD_TOKEN?: string;
  ANTHROPIC_API_KEY: string;
};

export const app = new Hono<{ Bindings: Bindings }>();

app.route("/", upload);
app.route("/", log);
app.route("/", captures);
app.route("/", today);
app.route("/", coverage);
app.route("/", calibration);

// Seeding runs before every request and only fills what is empty: once seeded it is one query of
// three COUNTs. It is not memoised, so an emptied database heals itself; the nightly cron refreshes. A failure is logged as a fixed
// string and does not take the request down (the next request retries).
async function seed(db: D1Database): Promise<void> {
  try {
    await ensureSeeded(db);
  } catch {
    console.error("seeding failed; will retry on the next request");
  }
}

export default {
  async fetch(request: Request, env: Bindings, ctx: ExecutionContext) {
    await seed(env.DB);
    return app.fetch(request, env, ctx);
  },
  // Nightly Cron Trigger (wrangler.jsonc): refresh the seed, then age knowledge.
  async scheduled(controller: ScheduledController, env: Bindings, ctx: ExecutionContext) {
    ctx.waitUntil(ensureSeeded(env.DB, { refresh: true }).then(() => runScheduled(env, new Date(controller.scheduledTime))));
  },
};
