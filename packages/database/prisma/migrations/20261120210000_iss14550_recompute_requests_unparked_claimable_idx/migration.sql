-- ISS-14550: the claim's index, widened to exclude BOTH park reasons.
--
-- ISS-13747 built `session_allocation_recompute_requests_claimable_idx` so the
-- claim no longer reads past requests parked as `statement_timeout`. ISS-14550
-- adds a second park reason: a request whose attempts reached the limit is now
-- parked as `abandoned` instead of deleted (Cosimo Corrigan, 2026-11-20: "the
-- row should be parked, not deleted"), and it waits for a human or for the
-- session's next enqueue rather than being released on a cycle.
--
-- WHY THE OLD INDEX IS NOT GOOD ENOUGH, since its predicate is still implied
-- by the claim's. An abandoned row keeps the `next_attempt_at` it already had,
-- which is in the past, so it sorts to the FRONT of this index's order and the
-- claim reads past it on every run. Unlike a timeout park, nothing releases it
-- on a cycle, so a session nothing writes to again stays in the set — which is
-- exactly the "reads past parked ones" cost ISS-13747 removed, arriving again
-- by a different route.
--
-- Alone in its file because CONCURRENTLY cannot run inside the transaction
-- Prisma wraps a multi-statement migration in, and without IF NOT EXISTS so a
-- retry fails over an INVALID index left by a cancelled build instead of
-- passing it (`scripts/lint/destructive-migrations/index-ddl.ts`). The old
-- index is dropped by the migration after this one, so no window exists with
-- neither index present.
CREATE INDEX CONCURRENTLY "session_allocation_recompute_requests_unparked_idx"
  ON "session_allocation_recompute_requests" ("next_attempt_at", "session_artifact_id")
  WHERE "last_error_code" IS DISTINCT FROM 'statement_timeout'
    AND "last_error_code" IS DISTINCT FROM 'abandoned';
