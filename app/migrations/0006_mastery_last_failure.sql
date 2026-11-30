-- Time of the most recent closed-book FAILURE that nextState applied. Written only by
-- the failure branch of attempt processing, never by the nightly decay job.
--
-- Timed evidence (last_timed_correct_at) is only established by a correct timed attempt
-- dated STRICTLY AFTER this instant. Attempts from one paper share an instant, so without
-- a dedicated column a wrong question and a right question on the same statement in the
-- same paper would certify or not certify retention depending on the arbitrary order the
-- batch happened to process them in. Date-only timestamps collapse a whole day to one
-- instant, and this column makes that collapse fail closed as well.
ALTER TABLE mastery ADD COLUMN last_failure_at TEXT;
