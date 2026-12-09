-- ISS-13747: the drain's claim reads due requests in `next_attempt_at` order
-- and never takes one parked as `statement_timeout`. This index holds only the
-- requests the claim can take, so it no longer reads past parked ones
-- (whitlockk, #9794; apps/api/AGENTS.md: a new WHERE filter needs index coverage).
--
-- Alone in its file because CONCURRENTLY cannot run inside the transaction
-- Prisma wraps a multi-statement migration in, and without IF NOT EXISTS so a
-- retry fails over an INVALID index left by a cancelled build instead of
-- passing it (`scripts/lint/destructive-migrations/index-ddl.ts`).
CREATE INDEX CONCURRENTLY "session_allocation_recompute_requests_claimable_idx"
  ON "session_allocation_recompute_requests" ("next_attempt_at", "session_artifact_id")
  WHERE "last_error_code" IS DISTINCT FROM 'statement_timeout';
