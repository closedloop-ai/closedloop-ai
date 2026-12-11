-- ISS-12817 (PLN-2251 M1): the copies of a canonical session. The merged row's
-- usage (`readLogicalSessionExtraUsage`) and the usage summary read copies by
-- `canonical_copy_id`; only copies carry a value, hence the predicate.
--
-- CONCURRENTLY, because desktop sync writes `session_detail` continuously; on
-- its own, because Prisma wraps a multi-statement file in one transaction and a
-- concurrent build refuses that (SQLSTATE 25001). No IF NOT EXISTS, so a retry
-- after a cancelled build fails closed on the INVALID index instead of passing
-- over it (`scripts/lint/destructive-migrations/index-ddl.ts`).
CREATE INDEX CONCURRENTLY "session_detail_canonical_copy_id_idx"
  ON "session_detail" ("canonical_copy_id")
  WHERE (canonical_copy_id IS NOT NULL);
