-- Mark-point wording for a pending draft, so the student's tick list shows what each point IS.
--
-- THIS NARROWS "mark-scheme text is never stored", it does not abandon it. That rule exists to keep
-- exam-board copyright out of the public REPOSITORY (seed data, fixtures, git). This table lives in
-- her own D1 instance and holds a mark scheme she already owns, only for the length of her own
-- marking session: rows are deleted when the draft is confirmed or rejected (db/attempts.ts) or when
-- the capture is discarded (routes/capture.ts). Nothing survives confirm or reject, and none of it
-- may ever be written to a file in the repository or logged.
CREATE TABLE draft_mark_point (
  question_attempt_id INTEGER NOT NULL REFERENCES question_attempt(id),
  idx INTEGER NOT NULL,
  text TEXT NOT NULL,
  statement_id INTEGER REFERENCES spec_statement(id),
  error_category_id INTEGER REFERENCES error_category(id),
  PRIMARY KEY (question_attempt_id, idx)
);

-- What she must be told about a capture (marks that did not add up, skipped question numbers,
-- unmapped questions), kept so it survives a backgrounded tab. Counts and shapes only, never text.
ALTER TABLE capture ADD COLUMN result_json TEXT;
