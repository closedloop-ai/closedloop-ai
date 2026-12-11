-- ISS-14298: delete the DefinitionVersionEditor rows the component sync wrote
-- (operator rulings, Marisol Ashgrove, 2026-11-16 and 2026-11-17). A sync row
-- recorded that a user's Desktop synced the definition bytes, which proves the
-- user had the file, not that they wrote it. A row the Artifact canvas fork
-- wrote (#9919) is authorship evidence and is kept.
--
-- DISCRIMINATOR: the fork writes its editor row in the same transaction as an
-- agent_component_versions row with source 'authored' (AUTHORED_REVISION_SOURCE),
-- definition_version_id = the editor's version and authored_by_id = the
-- editor's user. A row with that partner was written, or re-upserted on its
-- (version, user) key, by the fork. Every other row was written by the sync.
--
-- HAND-WRITTEN ON PURPOSE (packages/database/AGENTS.md): data only. The table
-- and its enum stay.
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
