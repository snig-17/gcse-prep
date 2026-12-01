// Regenerates seed/data/*.json from the spec PDFs. Run: node --experimental-strip-types seed/build-data.ts
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { extractJ277Statements } from "./extract-j277.ts";
import { extractScienceStatements } from "./extract-sciences.ts";

const here = dirname(fileURLToPath(import.meta.url));
const specs = resolve(here, "../../specs");
const SOURCES = [
  ["4BI1", "edexcel-igcse-biology-4BI1-spec.pdf"],
  ["4CH1", "edexcel-igcse-chemistry-4CH1-spec.pdf"],
  ["4PH1", "edexcel-igcse-physics-4PH1-spec.pdf"],
] as const;

for (const [subject, file] of SOURCES) {
  const rows = extractScienceStatements(resolve(specs, file), subject);
  writeFileSync(resolve(here, "data", `${subject}.json`), JSON.stringify(rows, null, 2) + "\n");
  console.log(subject, rows.length);
}

const j277 = extractJ277Statements(resolve(specs, "ocr-gcse-computer-science-J277-spec.pdf"));
writeFileSync(resolve(here, "data", "J277.json"), JSON.stringify(j277, null, 2) + "\n");
console.log("J277", j277.length);
