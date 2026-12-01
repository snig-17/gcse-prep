-- Initial schema. Columns are snake_case; src/db/ maps to camelCase domain types.
-- Exam question text and mark-scheme text are deliberately never stored.

CREATE TABLE spec_statement (
  id INTEGER PRIMARY KEY,
  subject TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  text TEXT NOT NULL,
  topic_path TEXT NOT NULL,
  assessed_on_paper_1 INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE exam_paper (
  id INTEGER PRIMARY KEY,
  subject TEXT NOT NULL,
  paper_code TEXT NOT NULL,
  date TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL,
  max_marks INTEGER NOT NULL
);

CREATE TABLE paper (
  id INTEGER PRIMARY KEY,
  subject TEXT NOT NULL,
  series TEXT NOT NULL,
  variant TEXT,
  paper_code TEXT NOT NULL
);

CREATE TABLE question (
  id INTEGER PRIMARY KEY,
  paper_id INTEGER NOT NULL REFERENCES paper(id),
  number TEXT NOT NULL,
  max_marks INTEGER NOT NULL
);

CREATE TABLE question_attempt (
  id INTEGER PRIMARY KEY,
  question_id INTEGER NOT NULL REFERENCES question(id),
  date TEXT NOT NULL,
  conditions TEXT NOT NULL
    CHECK (conditions IN ('closed_timed','closed_untimed','timed','open')),
  marks_available INTEGER NOT NULL,
  marks_awarded INTEGER NOT NULL,
  question_type TEXT NOT NULL
    CHECK (question_type IN ('short','calculation','extended_levels')),
  origin TEXT NOT NULL
    CHECK (origin IN ('manual','ai_pending','ai_confirmed'))
);

CREATE TABLE error_category (
  id INTEGER PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  subject_family TEXT NOT NULL
);

CREATE TABLE mark_loss (
  id INTEGER PRIMARY KEY,
  question_attempt_id INTEGER NOT NULL REFERENCES question_attempt(id),
  statement_id INTEGER REFERENCES spec_statement(id),
  error_category_id INTEGER REFERENCES error_category(id)
);

CREATE TABLE mark_reading (
  id INTEGER PRIMARY KEY,
  question_attempt_id INTEGER NOT NULL REFERENCES question_attempt(id),
  source TEXT NOT NULL CHECK (source IN ('self','ai','teacher')),
  marks INTEGER NOT NULL
);

CREATE TABLE mastery (
  statement_id INTEGER PRIMARY KEY REFERENCES spec_statement(id),
  state TEXT NOT NULL DEFAULT 'unseen'
    CHECK (state IN ('unseen','attempted','correct','retained','decayed')),
  last_correct_at TEXT,
  last_timed_correct_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE capture (
  id INTEGER PRIMARY KEY,
  r2_key TEXT NOT NULL,
  subject TEXT NOT NULL,
  uploaded_at TEXT NOT NULL,
  status TEXT NOT NULL
);
