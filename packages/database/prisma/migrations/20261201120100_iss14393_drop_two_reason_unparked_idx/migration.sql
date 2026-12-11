-- ISS-14393: drops the two-reason unparked index, superseded by the four-reason
-- one the migration before this created.
--
-- Separate file and ordered second so both indexes exist at once rather than
-- neither: the claim keeps an index covering its predicate throughout.
-- CONCURRENTLY for the same reason as the create, and IF EXISTS because a
-- database restored from before ISS-14550 never had this index.
DROP INDEX CONCURRENTLY IF EXISTS "session_allocation_recompute_requests_unparked_idx";
