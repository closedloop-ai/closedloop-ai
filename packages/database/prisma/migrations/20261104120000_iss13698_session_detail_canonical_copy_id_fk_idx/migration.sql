-- ISS-13698: an index for `session_detail_canonical_copy_id_fkey` (migration
-- 20261103180000). A project delete cascades into `session_detail`, and each
-- deleted row runs the FK's ON DELETE SET NULL as a lookup on
-- `canonical_copy_id` alone. ISS-8496's invariant
-- (`packages/database/__tests__/integration/iss8496-project-cascade-fk-indexes.integration.test.ts`)
-- requires a valid, non-partial index leading with that column. The partial
-- `session_detail_canonical_copy_id_idx` (20261103180050) does not count for it.
--
-- Alone in its file because CONCURRENTLY cannot run inside the transaction
-- Prisma wraps a multi-statement migration in, and without IF NOT EXISTS so a
-- retry fails over an INVALID index left by a cancelled build instead of
-- passing it (`scripts/lint/destructive-migrations/index-ddl.ts`).
CREATE INDEX CONCURRENTLY "session_detail_canonical_copy_id_fk_idx"
  ON "session_detail" ("canonical_copy_id");
