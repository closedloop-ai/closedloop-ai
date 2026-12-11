-- ISS-12817: the merged rows of an organization by their merged last activity.
-- The Sessions usage summary, its facet and status counts and its prior period
-- are Prisma reads, which cannot spell the list's COALESCE, so they window on
-- the same value as `merged_last_activity_at` in range OR (NULL and
-- `last_activity_at` in range) (`usage-summary-where.ts`). The second arm reads
-- `session_detail_org_last_activity_idx` (20261030130400); this index serves
-- the first, so the planner can OR the two index scans instead of reading the
-- whole organization. Only merged rows carry a value, hence the predicate.
--
-- CONCURRENTLY and on its own, as 20261103180450. No IF NOT EXISTS, so a retry
-- after a cancelled build fails closed on the INVALID index.
CREATE INDEX CONCURRENTLY "session_detail_org_merged_last_activity_idx"
  ON "session_detail" ("organization_id", "merged_last_activity_at")
  WHERE (merged_last_activity_at IS NOT NULL);
