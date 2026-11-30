import { Hono } from "hono";
import { upload } from "./routes/upload";

export type Bindings = {
  DB: D1Database;
  SCRIPTS: R2Bucket;
  UPLOAD_SIGNING_KEY: string;
  UPLOAD_TOKEN?: string;
};

const app = new Hono<{ Bindings: Bindings }>();

app.route("/", upload);

export default app;
