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
// with its "o" sub-items and nested "•" items rendered as "Item: a (x; y); b".
// Guidance (right column) does not align row-by-row with bullets, so it is attached at the
// level where it does align: per sub-topic, or per labelled group inside one (1.2.4 has
// Numbers/Characters/Images/Sound, each with its own Required/Not required block). Every
// bullet in the group carries the same guidance string, "Required: ...; ... Not required: ...".

const SUBTOPIC = /^\s+([12]\.\d+\.\d+)\s+(\S.*?)\s*$/;
const GUIDANCE_MARK = /(Required|Not required|Alternatives|Guidance)\b/;
const GUIDANCE_HEAD = /^(Required|Not required|Alternatives)\b/;

interface Bullet { text: string; subs: { text: string; subs: string[] }[] }
interface Group { sub: string; title: string; label: string; bullets: Bullet[]; guide: { head: string; items: { text: string; subs: string[] }[] }[] }

/** Join text pieces, repairing words hyphenated across a wrapped line ("peer-to- peer"), but not "count- and". */
const clean = (parts: string[]) =>
  parts.join(" ").replace(/-\s+(?!and\b|or\b)/g, "-").replace(/\s+/g, " ").trim();

const nest = (text: string, subs: string[]) =>
  subs.length ? `${text}${text.endsWith(":") ? "" : ":"} ${subs.join("; ")}` : text;

function renderBullet(b: Bullet): string {
  const subs = b.subs.map((x) => (x.subs.length ? `${x.text} (${x.subs.join("; ")})` : x.text));
  return nest(b.text, subs);
}

function renderGuidance(g: Group["guide"]): string | null {
  const parts = g
    .filter((sec) => sec.items.length)
    .map((sec) => {
      const items = sec.items.map((i) => (i.subs.length ? (i.text.endsWith(":") ? `${i.text} ${i.subs.join("; ")}` : `${i.text} (${i.subs.join("; ")})`) : i.text));
      return `${sec.head}: ${items.join("; ").replace(/[.:;\s]+$/, "")}.`;
    });
  return parts.length ? parts.join(" ") : null;
}

/** Extract every top-level content bullet of the OCR J277 specification. `pdfPath` must be absolute. */
export function extractJ277Statements(pdfPath: string): SpecStatement[] {
  const layout = execFileSync("pdftotext", ["-layout", pdfPath, "-"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const out: SpecStatement[] = [];
  let g = null as Group | null; // assigned inside closures, so widen against control-flow narrowing
  let lastB = 0;
  let lastG = 0;
  let sub = "";
  let title = "";
  let n = 0;
  let textCol = -1; // x offset (within the guidance column) of the last guidance item's text

  // Close the current group: emit its bullets, each carrying the group's guidance.
  const close = () => {
    if (!g) return;
    const guidance = renderGuidance(g.guide);
    for (const b of g.bullets) {
      n += 1;
      out.push({
        subject: "J277",
        code: `${g.sub}.${n}`,
        text: renderBullet({ text: clean([b.text]), subs: b.subs.map((x) => ({ text: clean([x.text]), subs: x.subs.map((y) => clean([y])) })) }),
        topicPath: [`${g.sub} ${g.title}`, g.label].filter(Boolean).join(" > "),
        assessedOnPaper1: g.sub.startsWith("1."),
        guidance,
      });
    }
    g = null;
  };
  const open = (label: string) => {
    close();
    g = { sub, title, label, bullets: [], guide: [] };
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
      const lead = line.length - line.trimStart().length;
      const head = SUBTOPIC.exec(line.slice(0, G));
      if (head && lead >= B - 3 && lead <= B + 3) {
        close();
        sub = head[1];
        title = head[2].trim();
        n = 0;
        open("");
      } else if (sub) {
        const raw = line.slice(B, G);
        const body = raw.trim();
        if (body) {
          const indent = raw.length - raw.trimStart().length;
          if (/^\d\.\d\s+–/.test(body)) {
            close();
            sub = "";
          } else if (raw[0] === "¨") {
            g!.bullets.push({ text: body.replace(/^¨\s+/, ""), subs: [] });
          } else if (indent === 0) {
            // Unbulleted label at the bullet column, e.g. "Numbers" inside 1.2.4: a new guidance group.
            open(body);
          } else if (g && g.bullets.length) {
            const b = g.bullets[g.bullets.length - 1];
            const last = b.subs[b.subs.length - 1];
            if (body.startsWith("•") && last) last.subs.push(body.replace(/^•\s*/, ""));
            else if (/^o\s/.test(body)) b.subs.push({ text: body.replace(/^o\s+/, ""), subs: [] });
            else if (last && last.subs.length) last.subs[last.subs.length - 1] += " " + body;
            else if (last) last.text += " " + body;
            else b.text += " " + body;
          }
        }
      }
      // Guidance column (right of the content column), also on heading and label lines.
      if (!sub || !g) continue;
      const graw = line.slice(G);
      const gt = graw.trim();
      if (!gt || /^\d$/.test(gt)) continue;
      const gLead = graw.length - graw.trimStart().length;
      const hd = GUIDANCE_HEAD.exec(gt);
      if (hd) {
        g.guide.push({ head: hd[1], items: [] });
        textCol = -1;
        continue;
      }
      const sec = g.guide[g.guide.length - 1];
      if (!sec) continue;
      const item = sec.items[sec.items.length - 1];
      const mark = /^([üû•§])(\s+)/.exec(gt);
      if (mark && mark[1] !== "§") {
        sec.items.push({ text: gt.slice(mark[0].length), subs: [] });
        textCol = gLead + mark[0].length;
      } else if (mark && item) {
        item.subs.push(gt.slice(mark[0].length));
        textCol = gLead + mark[0].length;
      } else if (item && Math.abs(gLead - textCol) <= 4 && !/\S\s{3,}\S/.test(gt)) {
        // Wrapped continuation of the previous item: it sits at that item's text column. Anything
        // else in this column is table or diagram content (operator tables, gate symbols, truth tables).
        if (item.subs.length && textCol > 8) item.subs[item.subs.length - 1] += " " + gt;
        else item.text += " " + gt;
      }
    }
  }
  close();
  return out;
}
