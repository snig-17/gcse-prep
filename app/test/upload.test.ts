import { env, exports } from "cloudflare:workers";
import { expect, it } from "vitest";
import { issueUploadUrl, upload } from "../src/routes/upload";

const call = (url: string, init?: RequestInit) => (exports as unknown as { default: { fetch(r: Request): Promise<Response> } }).default.fetch(new Request(url, init));

it("round trip: issue URL, PUT real bytes, read them back from R2, bytes match", async () => {
  const issued = await upload.fetch(
    new Request("http://x/api/upload-url", {
      method: "POST",
      body: JSON.stringify({ subject: "maths" }),
      headers: { Authorization: "Bearer secret" },
    }),
    { ...env, UPLOAD_TOKEN: "secret" } as typeof env,
  );
  expect(issued.status).toBe(200);
  const { url, key } = (await issued.json()) as { url: string; key: string };

  const bytes = new Uint8Array(200_000).map((_, i) => (i * 31 + 7) & 255);
  bytes.set(new TextEncoder().encode("%PDF-1.7"), 0);
  const put = await call(url, { method: "PUT", body: bytes, headers: { "Content-Length": String(bytes.length) } });
  expect(put.status).toBe(201);

  const obj = await env.SCRIPTS.get(key);
  expect(obj).not.toBeNull();
  expect(new Uint8Array(await obj!.arrayBuffer())).toEqual(bytes);

  const row = await env.DB.prepare("SELECT subject, status FROM capture WHERE r2_key = ?").bind(key).first();
  expect(row).toEqual({ subject: "maths", status: "pending" });
});

const put = (url: string, body = "a") => call(url, { method: "PUT", body, headers: { "Content-Length": String(body.length) } });
const rows = async (key: string) =>
  (await env.DB.prepare("SELECT COUNT(*) AS n FROM capture WHERE r2_key = ?").bind(key).first<{ n: number }>())!.n;

it("rejects a flipped signature (64 hex chars, reaches HMAC verify), swapped key/exp, and expiry; writes nothing", async () => {
  const { url, key } = await issueUploadUrl(env, "maths", "http://x");
  const u = new URL(url);
  const sig = u.searchParams.get("sig")!;
  const flipped = sig.slice(0, -1) + (sig.endsWith("0") ? "1" : "0");
  expect(flipped).toHaveLength(64);
  u.searchParams.set("sig", flipped);
  expect((await put(u.toString())).status).toBe(403);

  const other = await issueUploadUrl(env, "maths", "http://x");
  const swappedKey = new URL(url);
  swappedKey.searchParams.set("key", other.key); // valid sig for a different key
  expect((await put(swappedKey.toString())).status).toBe(403);
  const swappedExp = new URL(url);
  swappedExp.searchParams.set("exp", String(Number(swappedExp.searchParams.get("exp")) + 3600));
  expect((await put(swappedExp.toString())).status).toBe(403);

  const old = await issueUploadUrl(env, "maths", "http://x", Date.now() - 3_600_000);
  expect((await put(old.url)).status).toBe(403);

  for (const k of [key, other.key, old.key]) {
    expect(await env.SCRIPTS.get(k)).toBeNull();
    expect(await rows(k)).toBe(0);
  }
});

it("replay: second PUT is refused, object unchanged, exactly one capture row", async () => {
  const { url, key } = await issueUploadUrl(env, "maths", "http://x");
  expect((await put(url, "first")).status).toBe(201);
  expect((await put(url, "second")).status).toBe(412);
  expect(await (await env.SCRIPTS.get(key))!.text()).toBe("first");
  expect(await rows(key)).toBe(1);
});

it("D1 failure after the R2 write removes the orphaned object", async () => {
  const { url, key } = await issueUploadUrl(env, "maths", "http://x");
  const badEnv = { ...env, DB: { prepare: () => { throw new Error("d1 down"); } } } as unknown as typeof env;
  const res = await upload.fetch(new Request(url, { method: "PUT", body: "a", headers: { "Content-Length": "1" } }), badEnv);
  expect(res.status).toBe(500);
  expect(await env.SCRIPTS.get(key)).toBeNull();
});

it("POST /api/upload-url: 503 when token unset, 401 on missing/wrong bearer, 200 on right bearer", async () => {
  const req = (auth?: string) =>
    new Request("http://x/api/upload-url", { method: "POST", body: JSON.stringify({ subject: "maths" }), headers: auth ? { Authorization: auth } : {} });
  expect((await upload.fetch(req(), env)).status).toBe(503);
  expect((await upload.fetch(req("Bearer secret"), env)).status).toBe(503);
  const withTok = { ...env, UPLOAD_TOKEN: "secret" } as typeof env;
  expect((await upload.fetch(req(), withTok)).status).toBe(401);
  expect((await upload.fetch(req("Bearer wrong"), withTok)).status).toBe(401);
  expect((await upload.fetch(req("Bearer secret"), withTok)).status).toBe(200);
});
