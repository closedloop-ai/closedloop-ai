-- An index for `agent_component_versions_authored_by_id_fkey` (migration
-- 20261116120000). Deleting a user runs that FK's ON DELETE SET NULL as a
-- lookup on `authored_by_id` alone; without an index leading with it, the
-- delete scans the table.
--
-- Alone in its file because CONCURRENTLY cannot run inside the transaction
-- Prisma wraps a multi-statement migration in, and without IF NOT EXISTS so a
-- retry fails over an INVALID index left by a cancelled build instead of
-- passing it (`scripts/lint/destructive-migrations/index-ddl.ts`).
CREATE INDEX CONCURRENTLY "agent_component_versions_authored_by_id_idx"
  ON "agent_component_versions" ("authored_by_id");
