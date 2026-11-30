import { env, exports } from "cloudflare:workers";
import { expect, it } from "vitest";
import { issueUploadUrl } from "../src/routes/upload";

const call = (url: string, init?: RequestInit) => (exports as unknown as { default: { fetch(r: Request): Promise<Response> } }).default.fetch(new Request(url, init));

it("round trip: issue URL, PUT real bytes, read them back from R2, bytes match", async () => {
  const issued = await call("http://x/api/upload-url", {
    method: "POST",
    body: JSON.stringify({ subject: "maths" }),
  });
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

it("rejects tampered and expired URLs, and writes nothing", async () => {
  const { url, key } = await issueUploadUrl(env, "maths", "http://x");
  const bad = await call(url.replace("sig=", "sig=0"), { method: "PUT", body: "a", headers: { "Content-Length": "1" } });
  expect(bad.status).toBe(403);
  const old = await issueUploadUrl(env, "maths", "http://x", Date.now() - 3_600_000);
  expect((await call(old.url, { method: "PUT", body: "a", headers: { "Content-Length": "1" } })).status).toBe(403);
  expect(await env.SCRIPTS.get(key)).toBeNull();
  expect(await env.SCRIPTS.get(old.key)).toBeNull();
});
