import { execFileSync } from "node:child_process";
import type { SpecStatement } from "./extract-sciences";

// Method (Task 4, step 1). The J277 content pages are a two-column table (Content | Guidance).
//  - `pdftotext -raw` reads the page in content-stream order and fuses the two columns into
//    one run of text; there is no way to tell a content line from a guidance line. Rejected.
//  - `pdftotext -bbox` gives per-word coordinates and would work, but needs HTML parsing.
//  - `pdftotext -layout` interleaves the columns line by line, BUT keeps each column at a
//    stable x offset. So we keep the layout output and slice every line by column:
//    the content column is [bulletColumn, guidanceColumn), measured per page from the
//    position of the first-column bullet marker and the "Required"/"Guidance" markers.
//    That separates the columns cleanly, so -layout + column slicing is what we use.
// Granularity: one statement per top-level content bullet (the marker rendered as "¨"),
// including its "o" sub-items and wrapped continuation lines. Guidance (right column) is NOT
// attached: its rows do not align one-to-one with content bullets, so attaching it would
// invent a pairing.

const SUBTOPIC = /^\s+([12]\.\d+\.\d+)\s+(\S.*?)\s*$/;
const GUIDANCE_MARK = /(Required|Not required|Alternatives|Guidance)\b/;
const BULLET = /^(?:¨|o)\s+/;

interface Cursor { sub: string; title: string; label: string; n: number; text: string[] }

/** Extract every top-level content bullet of the OCR J277 specification. `pdfPath` must be absolute. */
export function extractJ277Statements(pdfPath: string): SpecStatement[] {
  const layout = execFileSync("pdftotext", ["-layout", pdfPath, "-"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const out: SpecStatement[] = [];
  let cur: Cursor | null = null;
  let lastB = 0;
  let lastG = 0;
  let label = "";
  let sub = "";
  let title = "";
  let counter = 0;

  const flush = () => {
    if (!cur) return;
    // Rejoin words hyphenated across a wrapped line ("peer-to- peer"), but not "count- and".
    const text = cur.text.join(" ").replace(/-\s+(?!and\b|or\b)/g, "-").replace(/\s+/g, " ").trim();
    counter = cur.n;
    out.push({
      subject: "J277",
      code: `${cur.sub}.${cur.n}`,
      text,
      topicPath: [`${cur.sub} ${cur.title}`, cur.label].filter(Boolean).join(" > "),
      assessedOnPaper1: cur.sub.startsWith("1."),
    });
    cur = null;
  };

  for (const page of layout.split("\f")) {
    const lines = page.split("\n");
    // Only pages that carry the content table (its bullet marker); continuation pages lack the header.
    if (!lines.some((l) => l.includes("¨"))) continue;
    const bulletCols = lines.map((l) => l.indexOf("¨")).filter((i) => i >= 0);
    const guideCols = lines.map((l) => l.search(GUIDANCE_MARK)).filter((i) => i > 40);
    const B = bulletCols.length ? Math.min(...bulletCols) : lastB;
    const G = guideCols.length ? Math.min(...guideCols) : lastG;
    lastB = B;
    lastG = G;
    for (const line of lines) {
      if (/Sub topic\s+Guidance/.test(line)) continue;
      const head = SUBTOPIC.exec(line.slice(0, G));
      if (head && line.length - line.trimStart().length >= B - 3 && line.length - line.trimStart().length <= B + 3) {
        flush();
        sub = head[1];
        title = head[2].trim();
        label = "";
        counter = 0;
        continue;
      }
      if (!sub) continue;
      const raw = line.slice(B, G);
      if (!raw.trim()) continue;
      const indent = raw.length - raw.trimStart().length;
      const body = raw.trim();
      if (raw[0] === "¨") {
        flush();
        cur = { sub, title, label, n: counter + 1, text: [body.replace(BULLET, "")] };
      } else if (indent === 0 && !/^\d\.\d\s+–/.test(body)) {
        // Unbulleted label at the bullet column, e.g. "Numbers" inside 1.2.4.
        flush();
        label = body;
      } else if (/^\d\.\d\s+–/.test(body)) {
        flush();
        sub = "";
      } else if (cur) {
        cur.text.push(body.replace(BULLET, ""));
      }
    }
    flush();
  }
  return out;
}
