-- Task 9 review fixes.
-- processing_started_at lets a run killed mid-flight be reclaimed after a TTL instead of stranding the capture.
ALTER TABLE capture ADD COLUMN processing_started_at TEXT;
-- Which upload a draft came from: "this upload's drafts" for the UI, and cleanup by capture
-- rather than by an in-memory id list that a crash destroys. NULL for manual attempts.
ALTER TABLE question_attempt ADD COLUMN capture_id INTEGER REFERENCES capture(id);
CREATE INDEX question_attempt_capture ON question_attempt (capture_id);
-- findOrCreatePaper is SELECT-then-INSERT; two concurrent captures of one paper must not duplicate it.
CREATE UNIQUE INDEX paper_subject_series_code_unique ON paper (subject, series, paper_code);
