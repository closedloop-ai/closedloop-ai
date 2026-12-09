-- ISS-13524: the one-row-per-organization key for `allocation_refresh_cursors`.
--
-- Alone in its file because CONCURRENTLY cannot run inside the transaction
-- Prisma wraps a multi-statement migration in, and without IF NOT EXISTS so a
-- retry fails over an INVALID index left by a cancelled build instead of
-- passing it (`scripts/lint/destructive-migrations/index-ddl.ts`).
CREATE UNIQUE INDEX CONCURRENTLY "allocation_refresh_cursors_organization_id_key"
  ON "allocation_refresh_cursors" ("organization_id");
