-- ISS-14393: the claim's index, widened to exclude ALL FOUR park reasons.
--
-- ISS-13747 excluded `statement_timeout`; ISS-14550 added `abandoned`. Two
-- more park reasons exist now, and neither is in the predicate this index
-- shipped with:
--
--   * `ambiguous_source` (ISS-14549), parked when a session's identity group
--     resolves to more than one source.
--   * `not_reconciled` (this ticket), parked when the projection refuses a
--     session for any other reconciliation failure. Before ISS-14393 such a
--     refusal settled the request as recomputed and left no row at all, so
--     this is a reason the queue did not previously hold.
--
-- WHY THE TWO-REASON INDEX IS NOT GOOD ENOUGH. Its predicate is still implied
-- by the claim's, so the index stays correct — but a row parked under either
-- new reason keeps the past `next_attempt_at` it already had, so it sorts to
-- the FRONT of this index's order and the claim reads past it on every run.
-- No schedule releases the other three: `ambiguous_source` never leaves
-- (Cosimo Corrigan, 2026-12-01: "There is no reason to release the
-- AmbiguousSource rows because they will never recover."), and `abandoned` and
-- `not_reconciled` leave only when a writer enqueues the session (2026-12-02).
-- So parked rows accumulate, which is the "reads past parked ones" cost
-- ISS-13747 removed, arriving a third time by a third route.
--
-- Alone in its file because CONCURRENTLY cannot run inside the transaction
-- Prisma wraps a multi-statement migration in, and without IF NOT EXISTS so a
-- retry fails over an INVALID index left by a cancelled build instead of
-- passing it (`scripts/lint/destructive-migrations/index-ddl.ts`). The
-- two-reason index is dropped by the migration after this one, so no window
-- exists with neither index present.
CREATE INDEX CONCURRENTLY "session_allocation_recompute_requests_unparked_all_idx"
  ON "session_allocation_recompute_requests" ("next_attempt_at", "session_artifact_id")
  WHERE "last_error_code" IS DISTINCT FROM 'statement_timeout'
    AND "last_error_code" IS DISTINCT FROM 'abandoned'
    AND "last_error_code" IS DISTINCT FROM 'ambiguous_source'
    AND "last_error_code" IS DISTINCT FROM 'not_reconciled';
