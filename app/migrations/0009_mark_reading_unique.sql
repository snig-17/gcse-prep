-- One reading per (attempt, source): a re-recorded reading replaces, never duplicates, so a
-- double-submit cannot double-weight an attempt in calibration.
CREATE UNIQUE INDEX mark_reading_attempt_source_unique ON mark_reading (question_attempt_id, source);
