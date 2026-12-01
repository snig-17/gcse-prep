-- Level descriptors for a pending draft of a LEVELS-MARKED answer (design 7.2a).
--
-- A History 16-marker or the J277 8-marker is marked against bands (L1 1-4, L2 5-8, ...), not
-- against a list of per-mark points. The first build rendered one tick box per available mark for
-- these questions and asked the model for per-mark wording that DOES NOT EXIST, so the student
-- ticked invented points and the tool recorded the count as her score, her mastery evidence, her
-- coverage and her calibration input. The descriptors live in their own table, separate from
-- draft_mark_point, so the tick list cannot be fed from them by accident.
--
-- The same narrowing of "mark-scheme text is never stored" applies as to draft_mark_point: these
-- rows are her own database, for the length of her own marking session, and are deleted when the
-- draft is confirmed or rejected (db/attempts.ts) or the capture is discarded (routes/capture.ts).
-- They must never reach a file in the repository or a log.
CREATE TABLE draft_level (
  question_attempt_id INTEGER NOT NULL REFERENCES question_attempt(id),
  idx INTEGER NOT NULL,
  level INTEGER NOT NULL,
  marks_from INTEGER NOT NULL,
  marks_to INTEGER NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (question_attempt_id, idx)
);
