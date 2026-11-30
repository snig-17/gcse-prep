import { Hono } from "hono";
import { log } from "./routes/log";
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

export default app;
