import { execFileSync } from "node:child_process";

export interface SpecStatement {
  subject: string;
  code: string;
  text: string;
  topicPath: string;
  assessedOnPaper1: boolean;
  /** Scope guidance ("Required: ...; Not required: ..."). Only J277 has it; the sciences leave it unset. */
  guidance?: string | null;
}

// Pearson marks Paper-2-only content with a trailing subject letter on the code.
const PAPER_2_SUFFIX: Record<string, string> = { "4BI1": "B", "4CH1": "C", "4PH1": "P" };

const STATEMENT = /^\s*([0-9]+\.[0-9]+[A-Z]?)\s+(\S.*)$/;
const TOPIC = /^\f?([0-9]+)\s+(\S.*)$/;
const SUBTOPIC = /^\s*\(([a-z])\)\s+(\S.*)$/;
const CONTINUATION = /^\s{4,}\S/;

/** Extract every numbered specification statement from a Pearson science spec PDF. `pdfPath` must be absolute. */
export function extractScienceStatements(pdfPath: string, subject: string): SpecStatement[] {
  const suffix = PAPER_2_SUFFIX[subject];
  if (!suffix) throw new Error(`Unknown science subject: ${subject}`);
  const layout = execFileSync("pdftotext", ["-layout", pdfPath, "-"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const lines = layout.split("\n");
  const out: SpecStatement[] = [];
  let topic = "";
  let subtopic = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const st = STATEMENT.exec(line);
    if (st) {
      let text = st[2].trim();
      while (i + 1 < lines.length && CONTINUATION.test(lines[i + 1]) && !STATEMENT.test(lines[i + 1])) {
        text += " " + lines[++i].trim();
      }
      const code = st[1];
      out.push({
        subject,
        code,
        text,
        topicPath: [topic, subtopic].filter(Boolean).join(" > "),
        assessedOnPaper1: !code.endsWith(suffix),
      });
      continue;
    }
    const sub = SUBTOPIC.exec(line);
    if (sub) { subtopic = sub[2].trim(); continue; }
    const top = TOPIC.exec(line);
    if (top && !/Pearson|Specification/.test(top[2]) && lines[i + 1]?.startsWith("The following sub-topics")) {
      topic = `${top[1]} ${top[2].trim()}`;
      subtopic = "";
    }
  }
  return out;
}
