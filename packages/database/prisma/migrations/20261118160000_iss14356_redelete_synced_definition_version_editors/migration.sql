-- ISS-14356: re-run the ISS-14298 delete of sync-written
-- DefinitionVersionEditor rows (ISS-14356 decision, Marisol Ashgrove,
-- 2026-11-17). API pods still running the pre-#9958 code during that rollout
-- could keep writing sync editor rows after
-- 20261117215434_iss14298_delete_synced_definition_version_editors ran. This
-- deploys only after #9958 is on production and no old pods remain, so
-- nothing writes those rows any more.
--
-- Same predicate as that migration: a row is kept only when an
-- agent_component_versions row with source 'authored' names its version and
-- its user (the canvas fork's partner); every other row was written by the
-- sync and is deleted.
--
-- HAND-WRITTEN ON PURPOSE (packages/database/AGENTS.md): data only.
--
-- IDEMPOTENT: a re-run deletes nothing new. No DROP, RENAME, ALTER TYPE or
-- TRUNCATE.

SET lock_timeout = '5s';

DELETE FROM "definition_version_editors" AS editors
WHERE NOT EXISTS (
  SELECT 1
  FROM "agent_component_versions" AS versions
  WHERE versions."definition_version_id" = editors."definition_version_id"
    AND versions."authored_by_id" = editors."user_id"
    AND versions."source" = 'authored'
);

RESET lock_timeout;
