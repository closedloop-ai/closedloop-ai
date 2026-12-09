-- An index for `agent_component_versions_forked_from_version_id_fkey`
-- (migration 20261116120000). Deleting a version row, which an organization
-- delete does for every row it owns, runs that FK's ON DELETE SET NULL as a
-- lookup on `forked_from_version_id` alone; without an index leading with it,
-- each deleted row scans the table.
--
-- Alone in its file because CONCURRENTLY cannot run inside the transaction
-- Prisma wraps a multi-statement migration in, and without IF NOT EXISTS so a
-- retry fails over an INVALID index left by a cancelled build instead of
-- passing it (`scripts/lint/destructive-migrations/index-ddl.ts`).
CREATE INDEX CONCURRENTLY "agent_component_versions_forked_from_version_id_idx"
  ON "agent_component_versions" ("forked_from_version_id");
