// Deployment declarations and the route table in docs/deploy.md. The doc makes covering EVERY route
// with Cloudflare Access a verified step; this fails if a route exists that the checklist does not list.
import { describe, expect, it } from "vitest";
import config from "../wrangler.jsonc?raw";
import deployDoc from "../../docs/deploy.md?raw";
import worker, { app } from "../src/index";

const json = JSON.parse(config.replace(/^\s*\/\/.*$/gm, ""));

describe("wrangler.jsonc", () => {
  it("declares the cron, the Worker's scheduled handler, and every binding", () => {
    expect(json.triggers.crons).toEqual(["17 2 * * *"]);
    expect(typeof worker.scheduled).toBe("function");
    expect(json.d1_databases[0].binding).toBe("DB");
    expect(json.r2_buckets[0].binding).toBe("SCRIPTS");
    expect(json.assets.directory).toBe("./public");
    expect(json.assets.run_worker_first).toContain("/api/*");
  });
  it("names all three secrets, so a deploy missing one is refused", () => {
    expect([...json.secrets.required].sort()).toEqual(["ANTHROPIC_API_KEY", "UPLOAD_SIGNING_KEY", "UPLOAD_TOKEN"]);
  });
  it("has no public URL until Access is attached", () => {
    expect(json.workers_dev).toBe(false);
    expect(json.preview_urls).toBe(false);
  });
  it("the doc tells the owner to replace the database_id placeholder", () => {
    expect(json.d1_databases[0].database_id).toBe("local-placeholder"); // the owner replaces it (deploy.md step 3)
    expect(deployDoc).toContain("local-placeholder");
  });
});

describe("docs/deploy.md", () => {
  it("lists every route the Worker serves in its Access table and its verification loop", () => {
    const routes = [...new Set(app.routes.filter((r) => r.method !== "ALL").map((r) => `${r.method} ${r.path}`))];
    expect(routes.length).toBeGreaterThanOrEqual(16);
    for (const r of routes) {
      const [method, path] = r.split(" ");
      expect(deployDoc, `route table row for ${r}`).toContain(`| ${method} | ${path} |`);
      // the not-logged-in loop probes each route (parameters as 0)
      const probe = path.replace(/:id/g, "0");
      expect(deployDoc, `verification probe for ${r}`).toContain(`"${method} ${probe}`);
    }
  });
  it("the not-logged-in loop passes only a redirect to cloudflareaccess.com, never a bare 403", () => {
    expect(deployDoc).toContain('"302 https://"*.cloudflareaccess.com/*) echo "PASS $r"');
    expect(deployDoc).toMatch(/\*\) echo "FAIL/);
    expect(deployDoc).not.toMatch(/"403[^"]*"\*?\) echo "PASS/);
    expect(deployDoc).not.toMatch(/seventeen/);
  });
  it("names every secret and says Access is required and the cost is unverified", () => {
    for (const s of ["UPLOAD_SIGNING_KEY", "UPLOAD_TOKEN", "ANTHROPIC_API_KEY"]) expect(deployDoc).toContain(s);
    expect(deployDoc).toMatch(/Put Cloudflare Access in front of EVERY route \(required, and verified\)/);
    expect(deployDoc).toMatch(/\*\*not\*\* a substitute/);
    expect(deployDoc).toMatch(/UNMEASURED/);
    expect(deployDoc).toMatch(/arithmetic/);
  });
});
