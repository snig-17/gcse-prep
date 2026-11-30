import { Hono } from "hono";

export type Bindings = {
  DB: D1Database;
  SCRIPTS: R2Bucket;
};

const app = new Hono<{ Bindings: Bindings }>();

export default app;
