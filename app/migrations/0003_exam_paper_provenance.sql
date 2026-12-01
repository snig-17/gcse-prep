-- Exam-date provenance. verified = 1 only when the date was read from the awarding
-- body's own published timetable; 0 means search-derived and must be re-checked.
ALTER TABLE exam_paper ADD COLUMN verified INTEGER NOT NULL DEFAULT 0;
-- 'AM' or 'PM' sitting.
ALTER TABLE exam_paper ADD COLUMN session TEXT;
CREATE UNIQUE INDEX exam_paper_subject_code_unique ON exam_paper (subject, paper_code);

-- spec_statement.code was UNIQUE on its own, but statement codes ("1.1") repeat across
-- subjects (Biology, Chemistry and Physics all number from 1.1). Rebuild so uniqueness is
-- per subject. SQLite cannot drop an inline UNIQUE, hence the table rebuild.
PRAGMA defer_foreign_keys = on;
CREATE TABLE spec_statement_new (
  id INTEGER PRIMARY KEY,
  subject TEXT NOT NULL,
  code TEXT NOT NULL,
  text TEXT NOT NULL,
  topic_path TEXT NOT NULL,
  assessed_on_paper_1 INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  UNIQUE (subject, code)
);
INSERT INTO spec_statement_new (id, subject, code, text, topic_path, assessed_on_paper_1, active)
  SELECT id, subject, code, text, topic_path, assessed_on_paper_1, active FROM spec_statement;
DROP TABLE spec_statement;
ALTER TABLE spec_statement_new RENAME TO spec_statement;
