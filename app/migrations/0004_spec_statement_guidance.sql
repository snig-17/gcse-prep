-- Scope guidance ("Required: ...; Not required: ...") from the J277 spec's guidance column.
-- Attached per sub-topic (denormalised onto each statement); NULL for subjects without it.
ALTER TABLE spec_statement ADD COLUMN guidance TEXT;
