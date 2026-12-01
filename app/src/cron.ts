import { decayAll } from "./db/decay";

/** Nightly: age knowledge. `now` is injectable for tests; the Worker passes the scheduled time. */
export async function runScheduled(env: { DB: D1Database }, now: Date = new Date()): Promise<number> {
  return decayAll(env.DB, now);
}
