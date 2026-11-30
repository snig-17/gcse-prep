// Structured-output schema and types for paper diagnosis.
// `unmapped` is NOT in the model's schema: it is derived in claude.ts from the codes returned,
// so the model cannot claim a question is mapped while citing nothing (or vice versa).

export const ERROR_CATEGORIES = [
  { key: "knowledge_gap", label: "Did not know or recall the content" },
  { key: "misread_question", label: "Misread what the question asked" },
  { key: "command_word_ignored", label: "Did not do what the command word required (e.g. 'explain' answered as 'state')" },
  { key: "incomplete_explanation", label: "Right idea but not developed enough for the marks" },
  { key: "wrong_terminology", label: "Used the wrong or imprecise technical term" },
  { key: "method_error", label: "Chose or applied the wrong method" },
  { key: "calculation_error", label: "Correct method, arithmetic or algebra slip" },
  { key: "rounding_error", label: "Rounded too early or to the wrong precision" },
  { key: "sig_figs", label: "Wrong number of significant figures or decimal places" },
  { key: "missing_unit", label: "Missing or wrong unit" },
  { key: "no_working_shown", label: "No working shown, so method marks were not available" },
  { key: "logic_error", label: "Algorithm, trace or program logic was wrong" },
  { key: "syntax_error", label: "Syntax or notation error in code or pseudocode" },
  { key: "diagram_error", label: "Diagram, graph or table drawn or labelled wrongly" },
] as const;

export type ErrorCategoryKey = (typeof ERROR_CATEGORIES)[number]["key"];
export const ERROR_CATEGORY_KEYS: readonly string[] = ERROR_CATEGORIES.map((c) => c.key);

export const QUESTION_TYPES = ["short", "calculation", "extended_levels"] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export type Loss = { statementCode: string; errorCategory: string; explanation: string };

export type QuestionDiagnosis = {
  number: string;
  marksAvailable: number;
  marksAwarded: number;
  questionType: QuestionType;
  statementCodes: string[];
  losses: Loss[];
  unmapped: boolean;
};

export type DiagnosisResult = { questions: QuestionDiagnosis[]; cacheReadTokens: number };

export type SpecStatement = {
  code: string;
  text: string;
  topicPath: string;
  /** J277 only: the spec's "Required" and "Not required" text for the sub-topic. */
  guidance?: string | null;
};

export type PaperDiagnosisInput = {
  subject: string;
  paperRef: string;
  /** Base64 image data (or data: URLs) of the marked script pages, in page order. */
  scriptImages: string[];
  /** Exists only in the request body; never persisted. */
  markSchemeText: string;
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
        required: ["number", "marksAvailable", "marksAwarded", "questionType", "statementCodes", "losses"],
        properties: {
          number: { type: "string" },
          marksAvailable: { type: "integer" },
          marksAwarded: { type: "integer" },
          questionType: { type: "string", enum: [...QUESTION_TYPES] },
          statementCodes: { type: "array", items: { type: "string" } },
          losses: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["statementCode", "errorCategory", "explanation"],
              properties: {
                statementCode: { type: "string" },
                errorCategory: { type: "string", enum: [...ERROR_CATEGORY_KEYS] },
                explanation: { type: "string" },
              },
            },
          },
        },
      },
    },
  },
} as const;
