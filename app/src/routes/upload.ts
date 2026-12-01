// GoodNotes export -> R2 transport. (Began as the Task 2 spike; this is the shipped path the Log
// screen and the iOS Shortcut both upload through, and design 7.6.1 records what the spike proved
// and what is still untested on a real device.)
//
// R2 *bindings* cannot presign URLs. S3-style presigning needs R2 S3-API
// credentials (access key id/secret) held as Worker secrets, signs against
// <account>.r2.cloudflarestorage.com, and cannot be exercised locally
// (miniflare does not serve the S3 API). So "presigned URL" here is our own:
// the Worker mints a short-lived HMAC-signed URL pointing at its own PUT
// route, which streams the body into the SCRIPTS binding. Same Shortcut flow
// (POST for a URL, PUT the file), provable offline.
import { Hono } from "hono";

export type UploadEnv = {
  DB: D1Database;
  SCRIPTS: R2Bucket;
  UPLOAD_SIGNING_KEY: string; // secret, HMAC key for signed PUT URLs
  UPLOAD_TOKEN?: string; // optional bearer for POST /api/upload-url (Access-excluded option)
};

const TTL_SECONDS = 600;
const SUBJECT_RE = /^[a-z0-9_-]{1,32}$/;
// The diagnosis request carries the PDF base64-encoded (+33%) under the API's 32MB request limit,
// so anything larger than ~23MB could never be diagnosed. Refuse at the door, not after the upload.
export const MAX_PDF_BYTES = 22 * 1024 * 1024;
const MAX_BYTES = MAX_PDF_BYTES;

const enc = new TextEncoder();

async function sign(secret: string, payload: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(payload)));
  return Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function verify(secret: string, payload: string, sig: string): Promise<boolean> {
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const bytes = sig.match(/^[0-9a-f]{64}$/) ? Uint8Array.from(sig.match(/../g)!, (h) => parseInt(h, 16)) : null;
  return bytes ? crypto.subtle.verify("HMAC", k, bytes, enc.encode(payload)) : false;
}

// Constant-time: compare SHA-256 digests (equal length) with timingSafeEqual.
async function safeEqual(a: string, b: string): Promise<boolean> {
  const [da, db] = await Promise.all([a, b].map((x) => crypto.subtle.digest("SHA-256", enc.encode(x))));
  return crypto.subtle.timingSafeEqual(da, db);
}

export async function issueUploadUrl(
  env: UploadEnv,
  subject: string,
  origin = "http://localhost",
  now = Date.now(),
): Promise<{ url: string; key: string }> {
  if (!SUBJECT_RE.test(subject)) throw new Error("invalid subject");
  const key = `${subject}/${crypto.randomUUID()}.pdf`;
  const exp = Math.floor(now / 1000) + TTL_SECONDS;
  const sig = await sign(env.UPLOAD_SIGNING_KEY, `${key}\n${exp}`);
  const url = `${origin}/api/upload?key=${encodeURIComponent(key)}&exp=${exp}&sig=${sig}`;
  return { url, key };
}

export const upload = new Hono<{ Bindings: UploadEnv }>();

upload.post("/api/upload-url", async (c) => {
  const token = c.env.UPLOAD_TOKEN;
  if (!token) return c.json({ error: "upload token not configured" }, 503); // fail closed
  if (!(await safeEqual(c.req.header("Authorization") ?? "", `Bearer ${token}`))) return c.json({ error: "unauthorized" }, 401);
  const body = await c.req.json<{ subject?: string }>().catch(() => ({} as { subject?: string }));
  try {
    return c.json(await issueUploadUrl(c.env, body.subject ?? "", new URL(c.req.url).origin));
  } catch {
    return c.json({ error: "invalid subject" }, 400);
  }
});

// The signature is the credential for this route (usable even if the route is
// excluded from Access).
upload.put("/api/upload", async (c) => {
  const key = c.req.query("key") ?? "";
  const exp = Number(c.req.query("exp"));
  const sig = c.req.query("sig") ?? "";
  if (!Number.isFinite(exp) || exp < Date.now() / 1000) return c.json({ error: "expired" }, 403);
  if (!(await verify(c.env.UPLOAD_SIGNING_KEY, `${key}\n${exp}`, sig))) return c.json({ error: "bad signature" }, 403);
  const len = Number(c.req.header("Content-Length") ?? "0");
  if (!len || len > MAX_BYTES) return c.json({ error: "Content-Length required, max 22MB" }, 413);
  const subject = key.split("/")[0];
  // Create-only: a replayed URL must not overwrite an object already consumed.
  const stored = await c.env.SCRIPTS.put(key, c.req.raw.body, {
    httpMetadata: { contentType: "application/pdf" },
    onlyIf: { etagDoesNotMatch: "*" },
  });
  if (stored === null) return c.json({ error: "already uploaded" }, 412);
  let captureId: number;
  try {
    const ins = await c.env.DB.prepare("INSERT INTO capture (r2_key, subject, uploaded_at, status) VALUES (?, ?, ?, 'pending')")
      .bind(key, subject, new Date().toISOString())
      .run();
    captureId = ins.meta.last_row_id;
  } catch (e) {
    await c.env.SCRIPTS.delete(key);
    throw e;
  }
  return c.json({ key, captureId }, 201);
});
