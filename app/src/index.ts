import { Hono } from "hono";
import { runScheduled } from "./cron";
import { calibration } from "./routes/calibration";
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

const app = new Hono<{ Bindings: Bindings }>();

app.route("/", upload);
app.route("/", log);
app.route("/", today);
app.route("/", coverage);
app.route("/", calibration);

export default {
  fetch: app.fetch,
  // Nightly Cron Trigger (wrangler.jsonc): age knowledge.
  async scheduled(controller: ScheduledController, env: Bindings, ctx: ExecutionContext) {
    ctx.waitUntil(runScheduled(env, new Date(controller.scheduledTime)));
  },
};
