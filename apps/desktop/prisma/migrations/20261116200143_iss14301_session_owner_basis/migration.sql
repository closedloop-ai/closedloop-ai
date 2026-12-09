-- ISS-14301: record how each session's owner was determined. Nullable with no
-- default and no backfill: a row written before this column existed has no
-- recorded basis, which is unknown, and is not guessed.
ALTER TABLE sessions ADD COLUMN owner_basis TEXT;
