import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { extractScienceStatements } from "../seed/extract-sciences";

// Absolute path to the repo root, independent of vitest's cwd (app/).
const repoRoot = () => execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const pdf = (name: string) => resolve(repoRoot(), "specs", name);

const BIO = pdf("edexcel-igcse-biology-4BI1-spec.pdf");
const CHEM = pdf("edexcel-igcse-chemistry-4CH1-spec.pdf");
const PHYS = pdf("edexcel-igcse-physics-4PH1-spec.pdf");

describe("science spec extraction", () => {
  it("extracts the verified statement counts", () => {
    expect(extractScienceStatements(BIO, "4BI1")).toHaveLength(176);
    expect(extractScienceStatements(CHEM, "4CH1")).toHaveLength(182);
    expect(extractScienceStatements(PHYS, "4PH1")).toHaveLength(195);
  });

  it("flags suffixed statements as Paper-2-only", () => {
    const phys = extractScienceStatements(PHYS, "4PH1");
    expect(phys.filter((s) => !s.assessedOnPaper1)).toHaveLength(48);
    expect(phys.find((s) => s.code === "1.30P")!.assessedOnPaper1).toBe(false);
    expect(phys.find((s) => s.code === "1.3")!.assessedOnPaper1).toBe(true);
    expect(extractScienceStatements(BIO, "4BI1").filter((s) => !s.assessedOnPaper1)).toHaveLength(42);
    expect(extractScienceStatements(CHEM, "4CH1").filter((s) => !s.assessedOnPaper1)).toHaveLength(52);
  });

  it("gives every statement unique code, text and a topic path", () => {
    for (const [p, s] of [[BIO, "4BI1"], [CHEM, "4CH1"], [PHYS, "4PH1"]] as const) {
      const r = extractScienceStatements(p, s);
      expect(new Set(r.map((x) => x.code)).size).toBe(r.length);
      for (const x of r) {
        expect(x.text.length).toBeGreaterThan(5);
        expect(x.topicPath).toMatch(/^\d+ .+ > .+/);
      }
    }
  });

  it("matches the committed seed JSON", () => {
    for (const [p, s] of [[BIO, "4BI1"], [CHEM, "4CH1"], [PHYS, "4PH1"]] as const) {
      const committed = JSON.parse(readFileSync(resolve(repoRoot(), "app/seed/data", `${s}.json`), "utf8"));
      expect(committed).toEqual(extractScienceStatements(p, s));
    }
  });
});
