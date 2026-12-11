-- ISS-12817: the Sessions list population index over a logical session's last
-- activity. The list (`session-list-definition.ts`) reads only canonical copies
-- (`canonical_copy_id IS NULL`), windows them on
-- `COALESCE(merged_last_activity_at, last_activity_at)` and orders by that
-- value DESC, then `session_started_at` DESC, then `artifact_id` DESC. This
-- index is the shape 20261030130400 gives the per-record list: the org, the
-- default sort's leading key and date window, then the tiebreak, so the first
-- page, the count and the keyset page stay index scans with the org as the
-- Index Cond. The predicate keeps copies out of it.
--
-- Hand-written: an expression key cannot be declared in schema.prisma, so the
-- differ ignores it both ways; it is listed in
-- `packages/database/__tests__/integration/psl-inexpressible-partial-indexes.integration.test.ts`.
--
-- CONCURRENTLY, because desktop sync writes `session_detail` continuously; on
-- its own, because Prisma wraps a multi-statement file in one transaction and a
-- concurrent build refuses that (SQLSTATE 25001). No IF NOT EXISTS, so a retry
-- after a cancelled build fails closed on the INVALID index instead of passing
-- over it (`scripts/lint/destructive-migrations/index-ddl.ts`).
CREATE INDEX CONCURRENTLY "session_detail_org_logical_last_activity_idx"
  ON "session_detail" ("organization_id", (COALESCE("merged_last_activity_at", "last_activity_at")) DESC, "artifact_id" DESC)
  WHERE (canonical_copy_id IS NULL);
