-- Time of the most recent closed-book attempt that nextState applied. Written only by
-- attempt processing, never by the nightly decay job: decay is a clock event, and a
-- paper sat before a decay run but logged after it must still count as timed evidence.
ALTER TABLE mastery ADD COLUMN last_attempt_at TEXT;
