// Runs inside Workers (no node imports): reads committed JSON, writes D1.
import bio from "./data/4BI1.json";
import chem from "./data/4CH1.json";
import phys from "./data/4PH1.json";
import j277 from "./data/J277.json";
import type { SpecStatement } from "./extract-sciences";
import { ERROR_CATEGORIES } from "../src/marking/schema";

export const SCIENCE_STATEMENTS: SpecStatement[] = [...bio, ...chem, ...phys];
export const J277_STATEMENTS: SpecStatement[] = j277;

/** Insert-or-update statements by (subject, code). Returns the number of statements written. */
export async function seedStatements(db: D1Database, statements: SpecStatement[]): Promise<number> {
  const stmt = db.prepare(
    `INSERT INTO spec_statement (subject, code, text, topic_path, assessed_on_paper_1, guidance)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT (subject, code) DO UPDATE SET text = ?3, topic_path = ?4, assessed_on_paper_1 = ?5, guidance = ?6`
  );
  for (let i = 0; i < statements.length; i += 100) {
    await db.batch(
      statements.slice(i, i + 100).map((s) => stmt.bind(s.subject, s.code, s.text, s.topicPath, s.assessedOnPaper1 ? 1 : 0, s.guidance ?? null))
    );
  }
  return statements.length;
}

export interface ExamPaperSeed {
  subject: string;
  paperCode: string;
  date: string; // ISO date
  session: "AM" | "PM";
  durationMinutes: number;
  maxMarks: number;
  verified: boolean;
}

// Cambridge: CONFIRMED PRIMARY, read from Cambridge's own June 2027 Zone 3 timetable PDF (specs/).
const CAMBRIDGE: ExamPaperSeed[] = [
  { subject: "0992", paperCode: "0992/12", date: "2027-05-12", session: "AM", durationMinutes: 90, maxMarks: 50, verified: true },
  { subject: "0992", paperCode: "0992/22", date: "2027-05-19", session: "AM", durationMinutes: 90, maxMarks: 50, verified: true },
  { subject: "0992", paperCode: "0992/32", date: "2027-05-19", session: "AM", durationMinutes: 45, maxMarks: 25, verified: true },
  { subject: "0992", paperCode: "0992/42", date: "2027-05-19", session: "AM", durationMinutes: 75, maxMarks: 25, verified: true },
];

// RISK: every Pearson and OCR date below is SEARCH-DERIVED and UNVERIFIED (verified = 0). They were not read from
// the board's own timetable. Durations and marks come from the specifications; the dates must be re-checked
// against the official timetables before anything schedules off them.
// GAP: Maths 4MA1 (two papers) is deliberately not seeded. The earlier research listed three maths dates
// (14 May, 27 May, 14 Jun) but 4MA1 has only two papers, so which dates are real is unknown.
const UNVERIFIED: ExamPaperSeed[] = [
  { subject: "J277", paperCode: "J277/01", date: "2027-05-10", session: "AM", durationMinutes: 90, maxMarks: 80, verified: false },
  { subject: "J277", paperCode: "J277/02", date: "2027-05-19", session: "PM", durationMinutes: 90, maxMarks: 80, verified: false },
  { subject: "4BI1", paperCode: "4BI1/1B", date: "2027-05-11", session: "AM", durationMinutes: 120, maxMarks: 110, verified: false },
  { subject: "4BI1", paperCode: "4BI1/2B", date: "2027-06-10", session: "AM", durationMinutes: 75, maxMarks: 70, verified: false },
  { subject: "4CH1", paperCode: "4CH1/1C", date: "2027-05-18", session: "PM", durationMinutes: 120, maxMarks: 110, verified: false },
  { subject: "4CH1", paperCode: "4CH1/2C", date: "2027-06-15", session: "AM", durationMinutes: 75, maxMarks: 70, verified: false },
  { subject: "4PH1", paperCode: "4PH1/1P", date: "2027-05-25", session: "AM", durationMinutes: 120, maxMarks: 110, verified: false },
  { subject: "4PH1", paperCode: "4PH1/2P", date: "2027-06-18", session: "AM", durationMinutes: 75, maxMarks: 70, verified: false },
  { subject: "1HI0", paperCode: "1HI0/1", date: "2027-05-20", session: "AM", durationMinutes: 80, maxMarks: 52, verified: false },
  { subject: "1HI0", paperCode: "1HI0/2", date: "2027-05-28", session: "AM", durationMinutes: 110, maxMarks: 64, verified: false },
  { subject: "1HI0", paperCode: "1HI0/3", date: "2027-06-09", session: "PM", durationMinutes: 90, maxMarks: 52, verified: false },
];

export const EXAM_PAPERS: ExamPaperSeed[] = [...CAMBRIDGE, ...UNVERIFIED];

/** Insert-or-update exam papers by (subject, paper_code). Returns the number written. */
export async function seedExamPapers(db: D1Database, papers: ExamPaperSeed[] = EXAM_PAPERS): Promise<number> {
  const stmt = db.prepare(
    `INSERT INTO exam_paper (subject, paper_code, date, session, duration_minutes, max_marks, verified)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
     ON CONFLICT (subject, paper_code) DO UPDATE SET date = ?3, session = ?4, duration_minutes = ?5, max_marks = ?6, verified = ?7`
  );
  await db.batch(
    papers.map((p) => stmt.bind(p.subject, p.paperCode, p.date, p.session, p.durationMinutes, p.maxMarks, p.verified ? 1 : 0))
  );
  return papers.length;
}

/** Insert-or-update error_category from the same list the marking prompt uses, so they cannot drift. */
export async function seedErrorCategories(db: D1Database): Promise<number> {
  const stmt = db.prepare(
    `INSERT INTO error_category (key, label, subject_family) VALUES (?1, ?2, ?3)
     ON CONFLICT (key) DO UPDATE SET label = ?2, subject_family = ?3`
  );
  await db.batch(ERROR_CATEGORIES.map((c) => stmt.bind(c.key, c.label, c.subject_family)));
  return ERROR_CATEGORIES.length;
}
