// Structured-output schema and types for paper diagnosis.
// `unmapped` is NOT in the model's schema: it is derived in claude.ts from the codes returned,
// so the model cannot claim a question is mapped while citing nothing (or vice versa).

// Design spec 7.4: the fixed taxonomy, drawn from examiner reports. Single source of truth:
// the prompt, the response schema's enum and the error_category seed all read this list.
// subject_family is not fixed by the spec; it is an assignment from what each category describes.
export const ERROR_CATEGORIES = [
  { key: "missing_unit", label: "Answer given without its unit, or with the wrong unit", subject_family: "science" },
  { key: "sig_figs", label: "Wrong number of significant figures or decimal places", subject_family: "science" },
  { key: "prefix_conversion", label: "Slip converting between unit prefixes (milli, kilo, mega and so on)", subject_family: "science" },
  { key: "no_working_shown", label: "No working shown, so method marks were not available", subject_family: "science" },
  { key: "described_not_explained", label: "Described what happens but did not explain why", subject_family: "all" },
  { key: "command_word_ignored", label: "Did not do what the command word required", subject_family: "all" },
  { key: "data_not_quoted", label: "Did not quote data from the stimulus, table or graph to support the answer", subject_family: "science" },
  { key: "erl_violation", label: "Used syntax outside the OCR Exam Reference Language where it was required", subject_family: "computing" },
  { key: "algorithm_not_specified", label: "Described an approach loosely instead of specifying the algorithm step by step", subject_family: "computing" },
  { key: "assertion_not_judgement", label: "Asserted a point without reaching a supported judgement", subject_family: "humanities" },
  { key: "criteria_not_stated", label: "Did not state the criteria the judgement was made against", subject_family: "humanities" },
  { key: "accuracy_vs_reliability", label: "Confused accuracy with reliability (or precision) when evaluating data", subject_family: "science" },
  { key: "spag", label: "Spelling, punctuation or grammar cost marks where they were assessed", subject_family: "all" },
] as const;

export type ErrorCategoryKey = (typeof ERROR_CATEGORIES)[number]["key"];
export const ERROR_CATEGORY_KEYS: readonly string[] = ERROR_CATEGORIES.map((c) => c.key);

export const QUESTION_TYPES = ["short", "calculation", "extended_levels"] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

// No free-text explanation: it would cost output tokens for text we never store, and it was a leak vector.
export type Loss = { statementCode: string; errorCategory: string };

/**
 * One mark point of one question, in mark-scheme order. `text` is the mark scheme's own wording
 * (short) so she can tick what she actually wrote. It is held with the PENDING draft only and deleted
 * on confirm or reject (migration 0010): a narrow, deliberate exception to "mark-scheme text is never
 * persisted", which protects the public repository, not her own database. It must never reach git or a log.
 */
export type MarkPoint = {
  text: string;
  /** "" when the point does not map to a statement. */
  statementCode: string;
  /** The category that applies if she did not write this point. */
  errorCategory: string;
};

/**
 * One published LEVEL of a levels-marked question (design 7.2a). A History 16-marker and the
 * J277 8-marker are marked against level descriptors (L1 1-4, L2 5-8, ...), NOT against a list
 * of per-mark points: asking for one point per available mark made the model invent mark-scheme
 * wording that does not exist, and the student then ticked 14 of 16 invented points and the
 * tool recorded 14/16 as her score, her mastery evidence, her coverage and her calibration input.
 */
export type LevelDescriptor = {
  /** 1-based level number as the mark scheme prints it. */
  level: number;
  /** The band's mark range, inclusive. */
  marksFrom: number;
  marksTo: number;
  /** The descriptor's own wording, short. */
  text: string;
};

export type QuestionDiagnosis = {
  number: string;
  marksAvailable: number;
  marksAwarded: number;
  questionType: QuestionType;
  statementCodes: string[];
  losses: Loss[];
  /** Short and calculation questions only. ALWAYS empty for `extended_levels`. */
  markPoints: MarkPoint[];
  /** `extended_levels` only. ALWAYS empty for the other types. */
  levels: LevelDescriptor[];
  unmapped: boolean;
};

/**
 * Marks at or above which a question is normally marked by LEVELS (a science 6-marker, the J277
 * 8-marker, a History 16-marker). Not a rule the mark schemes guarantee - some long questions
 * really do have per-mark points - which is why crossing it raises a notice for her and never a
 * refusal or a relabelling.
 */
export const LEVELS_LIKELY_MARKS = 6;

/**
 * A sign that `questionType` may be wrong. Nothing cross-checks that label - it is the model's own
 * word - and since design 7.2a it is the SOLE gate on a Critical: a History 16-marker the model
 * labels `short` gets 16 invented tick boxes. The two signs we can see are both the model
 * contradicting its own label, and they used to be dropped in silence (claude.ts dropped the bands,
 * db/attempts.ts refused them). The refusal stays; the SIGNAL now reaches her card.
 *
 * `bands_on_non_levels`: bands came back for a question labelled short or calculation.
 * `points_without_bands`: a question of LEVELS_LIKELY_MARKS marks or more came back as a per-mark
 * tick list with no bands at all.
 *
 * Numbers and shapes only, as every notice is: no question text, no mark-scheme text.
 */
export type QuestionTypeDoubt = {
  number: string;
  marksAvailable: number;
  /** The model's own label for the question. */
  questionType: QuestionType;
  kind: "bands_on_non_levels" | "points_without_bands";
};

export type DiagnosisResult = {
  questions: QuestionDiagnosis[];
  cacheReadTokens: number;
  /** Present only when expectedTotalMarks was given and the marks did not sum to it: a question was likely omitted. */
  totalMarksMismatch?: { expected: number; actual: number };
  /** Questions whose `questionType` the model's own output contradicts. Empty when there are none. */
  questionTypeDoubts: QuestionTypeDoubt[];
};

export type SpecStatement = {
  code: string;
  text: string;
  topicPath: string;
  /** J277 only: the spec's "Required" and "Not required" text for the sub-topic. */
  guidance?: string | null;
};

export type ScriptInput =
  | { kind: "pdf"; /** Base64 of the PDF bytes, no data: prefix. */ base64: string }
  | { kind: "images"; /** Base64 image data (or data: URLs), in page order. */ images: string[] };

export type PaperDiagnosisInput = {
  subject: string;
  paperRef: string;
  /**
   * The marked script. PDF is the production path (the Shortcut makes one PDF per capture, and the
   * API reads PDFs natively). Images stay supported for photographed paper.
   */
  script: ScriptInput;
  /** Exists only in the request body; never persisted. */
  markSchemeText: string;
  /** exam_paper.max_marks. When given, the returned marks are summed against it to detect an omitted question. */
  expectedTotalMarks?: number;
  statements: SpecStatement[];
};

export type RawQuestion = Omit<QuestionDiagnosis, "unmapped">;

export const DIAGNOSIS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["questions"],
  properties: {
    questions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["number", "marksAvailable", "marksAwarded", "questionType", "statementCodes", "losses", "markPoints", "levels"],
        properties: {
          number: { type: "string" },
          marksAvailable: { type: "integer" },
          marksAwarded: { type: "integer" },
          questionType: { type: "string", enum: [...QUESTION_TYPES] },
          statementCodes: { type: "array", items: { type: "string" } },
          markPoints: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["text", "statementCode", "errorCategory"],
              properties: {
                text: { type: "string" },
                statementCode: { type: "string" },
                errorCategory: { type: "string", enum: [...ERROR_CATEGORY_KEYS] },
              },
            },
          },
          // Levels-marked questions have descriptors, not per-mark points (design 7.2a).
          levels: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["level", "marksFrom", "marksTo", "text"],
              properties: {
                level: { type: "integer" },
                marksFrom: { type: "integer" },
                marksTo: { type: "integer" },
                text: { type: "string" },
              },
            },
          },
          losses: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["statementCode", "errorCategory"],
              properties: {
                statementCode: { type: "string" },
                errorCategory: { type: "string", enum: [...ERROR_CATEGORY_KEYS] },
              },
            },
          },
        },
      },
    },
  },
} as const;
