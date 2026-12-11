-- ISS-14550: drops the index the migration before this one replaced.
--
-- `session_allocation_recompute_requests_claimable_idx` (ISS-13747) excluded
-- only the `statement_timeout` park, so it still holds every request parked as
-- `abandoned`. Its replacement excludes both. Dropped second, so the claim is
-- never without an index.
--
-- CONCURRENTLY and alone in its file for the reason the create states.
DROP INDEX CONCURRENTLY IF EXISTS "session_allocation_recompute_requests_claimable_idx";
