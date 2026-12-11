-- PLN-2125: remove Judges data (operator ruling 2026-10-19: delete the code and
-- empty the rows). The tables stay until no deployed API reads them; the drop
-- lands separately (operator ruling 2026-10-27).
--
-- HAND-WRITTEN ON PURPOSE (packages/database/AGENTS.md): data only.
--
-- `prompt_registry` is emptied here and kept: its table and the AGENT prompt
-- type stay.
--
-- ORDER. Children before parents: `judge_human_scores` references
-- `judge_scores` and `artifact_evaluations`; `judge_scores` references
-- `artifact_evaluations` and `prompt_registry`. Each FK would cascade or null
-- out on its own, but deleting leaf-first keeps every statement's effect
-- confined to the table it names.
--
-- IDEMPOTENT: a re-run deletes nothing. No DROP, RENAME, ALTER TYPE or
-- TRUNCATE.

SET lock_timeout = '5s';

DELETE FROM "judge_human_scores";
DELETE FROM "judge_scores";
DELETE FROM "artifact_evaluations";
DELETE FROM "prompt_registry";

RESET lock_timeout;
