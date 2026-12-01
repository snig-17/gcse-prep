import { Hono } from "hono";
import { DEFAULT_CAPACITY_MINUTES, computeToday } from "../db/readmodel";

export const today = new Hono<{ Bindings: { DB: D1Database } }>();

// Her queue. `?minutes=` sets the time budget. Items carry `datesUnverified` through from
// the scheduler: The Today screen surfaces it.
today.get("/api/today", async (c) => {
  const raw = c.req.query("minutes");
  const minutes = raw === undefined ? DEFAULT_CAPACITY_MINUTES : Number(raw);
  if (!Number.isFinite(minutes) || minutes <= 0) return c.json({ error: "minutes must be a positive number" }, 400);
  return c.json(await computeToday(c.env.DB, new Date(), minutes));
});
