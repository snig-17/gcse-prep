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
    // Sub-items keep their boundaries ("; ") and the nested level renders as parentheses, no raw glyphs.
    expect(s.find((x) => x.code === "1.2.2.2")!.text).toBe("Common types of storage: Optical; Magnetic; Solid state");
    expect(s.find((x) => x.code === "1.3.2.1")!.text).toBe("Modes of connection: Wired (Ethernet); Wireless (Wi-Fi; Bluetooth)");
    // Raw glyphs AND raw control characters: pdftotext renders some private-use glyphs as control
    // characters (a literal U+0007 reached the committed 1.5.1 guidance), which are invisible in a
    // diff and would be sent to the model and shown to her inside a statement.
    expect(s.every((x) => !/[•¨]|[\x00-\x08\x0b-\x1f\x7f]/.test(x.text))).toBe(true);
    expect(s.find((x) => x.code === "1.3.1.3")!.text).toBe("The different roles of computers in a client-server and a peer-to-peer network");
    expect(s.find((x) => x.code === "1.2.4.8")!.topicPath).toBe("1.2.4 Data storage > Characters");
  });

  it("attaches each sub-topic's Required / Not required guidance to its bullets", () => {
    const g = (code: string) => s.find((x) => x.code === code)!.guidance!;
    expect(s.every((x) => typeof x.guidance === "string" && x.guidance.startsWith("Required:"))).toBe(true);
    // 1.2.2: the explicit exclusion must travel with every bullet of the sub-topic.
    const secondary = s.filter((x) => x.topicPath.startsWith("1.2.2"));
    expect(secondary).toHaveLength(4);
    for (const x of secondary) {
      expect(x.guidance).toContain("Not required: Understanding of the component parts of these types of storage.");
      expect(x.guidance).toContain("Recognise a range of secondary storage devices/media");
    }
    // 1.2.4 has four labelled groups, each with its own guidance block.
    expect(g("1.2.4.1")).toContain("Denary number range 0 – 255");
    expect(g("1.2.4.6")).toContain("Not required: Memorisation of character set codes.");
    expect(g("1.2.4.9")).toContain("Metadata stores additional image information");
    expect(g("1.2.4.12")).toContain("Bit depth");
    expect(g("1.2.3.1")).toContain("Alternatives: Use of 1,024");
    expect(g("1.2.3.1")).toContain("image width (px)");
    // 29 distinct blocks: 26 sub-topics, with 1.2.4 split into four groups.
    expect(new Set(s.map((x) => x.guidance)).size).toBe(29);
  });

  it("keeps guidance free of the operator, gate and truth-table pictures", () => {
    for (const x of s) expect(x.guidance).not.toMatch(/\S\s{3,}\S|[üû§¨•]|[\x00-\x08\x0b-\x1f\x7f]|Version 3\.1|Cambridge OCR|Flowchart symbols|Conjunction/);
    // A dropped table must take its introduction with it: 2.2.1's guidance ended "Recognise and
    // use the following operators." with the operator table (rightly) removed, promising a list
    // that was not there.
    for (const x of s) expect(x.guidance, x.code).not.toMatch(/the following [a-z ]*\.?\s*$/i);
    expect(s.find((x) => x.code === "2.4.1.1")!.guidance).toContain("Alternatives: Use of other valid notation");
  });

  it("matches the committed seed JSON", () => {
    expect(JSON.parse(readFileSync(resolve(repoRoot(), "app/seed/data/J277.json"), "utf8"))).toEqual(s);
  });
});
