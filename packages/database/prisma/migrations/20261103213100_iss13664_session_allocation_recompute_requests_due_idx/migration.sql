-- ISS-13664: the drain's claim reads due requests in `next_attempt_at` order.
--
-- Alone in its file because CONCURRENTLY cannot run inside the transaction
-- Prisma wraps a multi-statement migration in, and without IF NOT EXISTS so a
-- retry fails over an INVALID index left by a cancelled build instead of
-- passing it (`scripts/lint/destructive-migrations/index-ddl.ts`).
CREATE INDEX CONCURRENTLY "session_allocation_recompute_requests_next_attempt_at_idx"
  ON "session_allocation_recompute_requests" ("next_attempt_at");
