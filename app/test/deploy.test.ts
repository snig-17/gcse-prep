// Deployment declarations and the route table in docs/deploy.md. The doc makes covering EVERY route
// with Cloudflare Access a verified step; this fails if a route exists that the checklist does not list.
import { env } from "cloudflare:workers";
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
  // This assertion INVERTED once the database was really created (2026-12-01). It used to require
  // the placeholder to be present and deploy.md to tell the owner to replace it. The remote D1
  // database now exists and its id is committed, so the invariant that protects a deploy is the
  // opposite one: the id must be a real D1 uuid and must never fall back to the placeholder, which
  // deploys cleanly and points at nothing. Keeping the old assertion would have required reverting a
  // real resource to satisfy a test about not having one.
  it("the database_id is a real D1 uuid, never the placeholder", () => {
    expect(json.d1_databases[0].database_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(json.d1_databases[0].database_id).not.toBe("local-placeholder");
    expect(json.d1_databases[0].database_name).toBe("gcse-revision");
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
  // The expected-tables list drifted once already: it omitted draft_mark_point, so a database stuck
  // one migration short would have matched it and failed only on the first paper.
  //
  // This test used to require each table name to appear SOMEWHERE in deploy.md, and
  // `draft_mark_point` and `draft_level` also appear in the troubleshooting prose - so deleting
  // them from step 5's expected list still passed. It was a test that could not fail at the thing
  // it was for. The LIST ITSELF is now pinned: extracted from step 5, in order, and compared with
  // what a fully migrated database holds, so it fails if a table is added without the doc, if a
  // name is deleted from the list, or if the two fall out of alphabetical step.
  it("pins step 5's expected-tables list to what a fully migrated database has", async () => {
    // Exactly what the documented command prints, against a database with every migration applied
    // (the test setup applies them all). The doc's command must carry the same filters, or its
    // output and this list would not be comparable.
    const command = "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%' ORDER BY 1";
    expect(deployDoc, "step 5's command").toContain(command);
    const { results } = await env.DB.prepare(command).all<{ name: string }>();
    expect(results.length).toBeGreaterThan(10);

    // Step 5's list, and only step 5's list: the sentence between "lists" and its full stop.
    const span = /\n`npx wrangler d1 execute[^\n]*sqlite_master[^\n]*\nlists [^\n]*\n([^\n]*)\n/.exec(deployDoc);
    expect(span, "step 5's expected-tables list").not.toBeNull();
    const listed = [...span![1].matchAll(/`([A-Za-z0-9_]+)`/g)].map((m) => m[1]);
    expect(listed).toEqual(results.map((r) => r.name));
  });

  // Step 1's own gate used to be a bare `npm test`, which shells out to pdftotext and reads
  // specs/*.pdf in the node project: the FIRST instruction failed on a clean machine.
  it("step 1 names the test prerequisites, or gates on the project that needs none", () => {
    expect(deployDoc).toMatch(/poppler-utils/);
    expect(deployDoc).toMatch(/pdftotext/);
    expect(deployDoc).toMatch(/specs\/\*\.pdf/);
    expect(deployDoc).toMatch(/npm test -- --project workers/);
    expect(deployDoc).toMatch(/npm test -- --project node/);
  });

  it("names every secret and says Access is required and the cost is unverified", () => {
    for (const s of ["UPLOAD_SIGNING_KEY", "UPLOAD_TOKEN", "ANTHROPIC_API_KEY"]) expect(deployDoc).toContain(s);
    expect(deployDoc).toMatch(/Put Cloudflare Access in front of EVERY route \(required, and verified\)/);
    expect(deployDoc).toMatch(/\*\*not\*\* a substitute/);
    expect(deployDoc).toMatch(/UNMEASURED/);
    expect(deployDoc).toMatch(/arithmetic/);
  });
});
