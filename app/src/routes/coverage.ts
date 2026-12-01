import { Hono } from "hono";
import { computeCoverage } from "../db/readmodel";

export const coverage = new Hono<{ Bindings: { DB: D1Database } }>();

// Per subject, never pooled: granularity differs (J277 has 89 statements of wildly varying
// breadth, Biology 176), so a combined number would be meaningless. The top level of the
// response is exactly the subject codes.
coverage.get("/api/coverage", async (c) => c.json(await computeCoverage(c.env.DB, new Date())));
