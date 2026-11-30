-- Which statements an attempt bears on, and whether each was answered correctly.
-- mark_loss alone cannot say this: a CORRECT answer loses no marks, so it leaves no
-- mark_loss row, yet it is exactly the evidence mastery needs.
--
-- `applied` marks evidence already folded into mastery. It is what lets mastery be updated
-- incrementally (preserving decay history, and the "logged order" the state machine's
-- lateness rules are defined over) instead of replayed from scratch. It is only ever set
-- by recomputeMastery, and recomputeMastery only considers rows whose attempt is not
-- ai_pending, so a draft can never be applied.
CREATE TABLE attempt_statement (
  question_attempt_id INTEGER NOT NULL REFERENCES question_attempt(id),
  statement_id INTEGER NOT NULL REFERENCES spec_statement(id),
  correct INTEGER NOT NULL CHECK (correct IN (0,1)),
  applied INTEGER NOT NULL DEFAULT 0 CHECK (applied IN (0,1)),
  PRIMARY KEY (question_attempt_id, statement_id)
);
CREATE INDEX attempt_statement_statement ON attempt_statement (statement_id, applied);
