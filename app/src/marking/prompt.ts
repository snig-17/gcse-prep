import { ERROR_CATEGORIES, type PaperDiagnosisInput, type SpecStatement } from "./schema";

// Order matters for caching: everything here is stable content, assembled
// taxonomy -> statements -> mark scheme. Breakpoints sit on the taxonomy and the statement list, the
// blocks reused across papers; the per-paper mark scheme follows them uncached.
// Nothing volatile (paper ref, images) may appear in system, or the prefix never hits.

type SystemBlock = { type: "text"; text: string; cache_control?: { type: "ephemeral"; ttl: "1h" } };
const BREAKPOINT = { type: "ephemeral", ttl: "1h" } as const;

export function taxonomyBlock(): string {
  const cats = ERROR_CATEGORIES.map((c) => `- ${c.key}: ${c.label}`).join("\n");
  return [
    // Design 7.6 is explicit about how a script arrives: "She annotates nothing and writes no
    // score." The premise must match, or marksAwarded and the losses are read off annotations that
    // are not there - and that number is shown to her as the AI's reading, and is the only input to
    // the disagreement flag and to escalation ordering.
    "You are marking a GCSE student's past-paper script that is UNMARKED. It carries no marker's annotations and no score: the student writes neither.",
    "Mark each answer yourself, against the mark scheme supplied below and nothing else. For every question, decide the marks earned, work out which spec statements it tests, and for every mark lost, which statement it was lost on and why.",
    "",
    "Rules:",
    "- Use only statement codes from the spec statement list below. Never invent a code.",
    "- Statement breadth varies enormously: a bullet may be a single word (e.g. 'Cache') or cover eight sub-items. Map to the statement the lost mark actually belongs to, not merely the nearest topic.",
    "- Each sub-topic carries scope guidance with 'Required' and 'Not required' text. Never map a question to a statement if that aspect is listed under 'Not required': the exam board has said it will not be examined, so do not send the student to revise it. If nothing fits, return an empty statementCodes list for that question.",
    "- The `number` of each question is its printed number only, never any question text: digits with an optional decimal part and a short bracketed suffix, as printed. Examples: 1, 3.2a, 01.1, 4 (b)(ii), 12(a)(i). At most 14 characters.",
    "- Cover every question on the paper, including full-mark ones (statementCodes only, no losses).",
    "- Each loss needs one error category from the taxonomy.",
    "- `questionType` is `short`, `calculation` or `extended_levels`. `extended_levels` means the mark scheme marks it against LEVEL DESCRIPTORS (bands such as Level 1 1-4 marks, Level 2 5-8 marks), not against a list of individual mark points: History 16-markers, science 6-markers and the OCR J277 8-marker are of this kind.",
    "- For a `short` or `calculation` question return markPoints: one entry per available mark, in mark-scheme order, and an EMPTY levels list. `text` is a short plain wording of that mark point taken from the mark scheme (at most 160 characters), so the student can tick the points she actually wrote. `statementCode` is the statement the point tests, or an empty string. `errorCategory` is the category that would apply if the student had missed that point. Describe the mark point only: never quote the question or the student's answer.",
    "- For an `extended_levels` question return an EMPTY markPoints list and instead return levels: one entry per published level, in order, with `level`, the band's inclusive `marksFrom` and `marksTo`, and the descriptor's own short wording as `text`. Such a question has no per-mark points, so NEVER invent one point per available mark for it: take the levels from the mark scheme and nothing else. If the mark scheme shows no levels for it, return an empty levels list rather than inventing bands.",
    "- For an `extended_levels` question your `marksAwarded` is a reading for the student to disagree with, not a verdict: she judges the level herself against these descriptors.",
    "- Return no prose beyond the structured fields. Do not reproduce the question text or the rest of the mark scheme.",
    "",
    "Error taxonomy (use the key exactly):",
    cats,
  ].join("\n");
}

const NUMERIC = new Intl.Collator("en", { numeric: true });

export function statementsBlock(subject: string, statements: SpecStatement[]): string {
  // Sorted so the same spine always renders the same bytes regardless of query order.
  const sorted = [...statements].sort(
    (a, b) => NUMERIC.compare(a.topicPath, b.topicPath) || NUMERIC.compare(a.code, b.code),
  );
  const lines = [`Spec statement list for ${subject}. Codes are the only valid statementCode values.`];
  let lastHeader = "";
  for (const s of sorted) {
    const guidance = s.guidance?.trim() ?? "";
    const header = `${s.topicPath}\u0000${guidance}`;
    if (header !== lastHeader) {
      lines.push("", `## ${s.topicPath}`);
      if (guidance) lines.push(`Scope guidance: ${guidance}`);
      lastHeader = header;
    }
    lines.push(`- ${s.code}: ${s.text}`);
  }
  return lines.join("\n");
}

export function buildSystem(input: Pick<PaperDiagnosisInput, "subject" | "statements" | "markSchemeText">): SystemBlock[] {
  return [
    // Breakpoint 1: identical across every subject.
    { type: "text", text: taxonomyBlock(), cache_control: BREAKPOINT },
    // Breakpoint 2: identical across every paper of a subject.
    { type: "text", text: statementsBlock(input.subject, input.statements), cache_control: BREAKPOINT },
    // Stable only within one paper, and we make one request per paper: caching it would pay the
    // write premium for a read that never comes. Deliberately after the last breakpoint.
    { type: "text", text: `Mark scheme for this paper:\n${input.markSchemeText}` },
  ];
}

function imageBlock(img: string) {
  const m = /^data:(image\/(?:png|jpeg|gif|webp));base64,(.*)$/s.exec(img);
  if (m) return { type: "image" as const, source: { type: "base64" as const, media_type: m[1] as "image/png", data: m[2] } };
  const media_type = img.startsWith("iVBOR") ? "image/png" : img.startsWith("UklGR") ? "image/webp" : "image/jpeg";
  return { type: "image" as const, source: { type: "base64" as const, media_type: media_type as "image/png", data: img } };
}

export function buildMessages(input: Pick<PaperDiagnosisInput, "paperRef" | "script">) {
  // The script rides in messages, never system, so the cached prefix is untouched. It precedes the text.
  const script =
    input.script.kind === "pdf"
      ? [{ type: "document" as const, source: { type: "base64" as const, media_type: "application/pdf" as const, data: input.script.base64 } }]
      : input.script.images.map(imageBlock);
  return [
    {
      role: "user" as const,
      content: [
        ...script,
        { type: "text" as const, text: `The student's unmarked script for paper ${input.paperRef}. Mark and diagnose every question on the paper against the mark scheme supplied.` },
      ],
    },
  ];
}
