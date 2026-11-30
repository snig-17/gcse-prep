import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { extractJ277Statements } from "../seed/extract-j277";

const repoRoot = () => execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const PDF = resolve(repoRoot(), "specs/ocr-gcse-computer-science-J277-spec.pdf");

describe("J277 spec extraction", () => {
  const s = extractJ277Statements(PDF);

  it("extracts one statement per content bullet, cross-checked against the PDF's bullet markers", () => {
    const markers = execFileSync("pdftotext", ["-layout", PDF, "-"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
      .split("¨").length - 1;
    expect(markers).toBe(89);
    expect(s).toHaveLength(markers);
  });

  it("files every bullet under a 1.x or 2.x sub-topic, and covers all 26 sub-topics", () => {
    expect(s.every((x) => x.subject === "J277" && /^[12]\.\d\.\d /.test(x.topicPath))).toBe(true);
    const subs = new Set(s.map((x) => x.topicPath.split(" ")[0]));
    expect(subs.size).toBe(26);
    expect(s.find((x) => x.topicPath.startsWith("1.2.3"))).toBeDefined();
  });

  it("assigns papers by topic: 1.x is Paper 1, 2.x is Paper 2", () => {
    expect(s.filter((x) => x.code.startsWith("1.")).every((x) => x.assessedOnPaper1)).toBe(true);
    expect(s.filter((x) => x.code.startsWith("2.")).every((x) => !x.assessedOnPaper1)).toBe(true);
    expect(s.filter((x) => x.assessedOnPaper1)).toHaveLength(53);
    expect(s.filter((x) => !x.assessedOnPaper1)).toHaveLength(36);
  });

  it("keeps columns separate: content text, no guidance leakage, sub-items attached", () => {
    for (const x of s) {
      expect(x.text.length).toBeGreaterThan(3);
      expect(x.text).not.toMatch(/Required|Not required|Alternatives|Version 3\.1|Cambridge OCR|[üû§]/);
    }
    expect(new Set(s.map((x) => x.code)).size).toBe(s.length);
    expect(s.find((x) => x.code === "1.2.2.2")!.text).toBe("Common types of storage: Optical Magnetic Solid state");
    expect(s.find((x) => x.code === "1.3.1.3")!.text).toBe("The different roles of computers in a client-server and a peer-to-peer network");
    expect(s.find((x) => x.code === "1.2.4.8")!.topicPath).toBe("1.2.4 Data storage > Characters");
  });

  it("matches the committed seed JSON", () => {
    expect(JSON.parse(readFileSync(resolve(repoRoot(), "app/seed/data/J277.json"), "utf8"))).toEqual(s);
  });
});
