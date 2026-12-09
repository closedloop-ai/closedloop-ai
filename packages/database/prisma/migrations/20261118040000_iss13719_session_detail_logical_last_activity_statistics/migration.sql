-- ISS-13719: expression statistics for a logical session's last activity, the
-- Sessions list's date window (`session-list-definition.ts`,
-- `COALESCE(merged_last_activity_at, last_activity_at)`), which every
-- statement over the Sessions summary cohort filters on.
--
-- The only statistics on that expression come from
-- `session_detail_org_logical_last_activity_idx` (migration 20261103180450),
-- which is partial, and PostgreSQL's estimator does not use a partial index's
-- expression statistics. Without them the window is estimated from default
-- selectivities: on production's largest organization (read-only EXPLAIN,
-- 2026-11-16 and 2026-11-17) the unfiltered cohort was estimated at 233 to 278
-- rows for windows of 1,477 to 17,632 actual rows. A table-wide histogram on
-- the expression gives the planner the window's share of the table. It is not
-- conditional on organization, canonical status or filters.
--
-- Hand-written: schema.prisma cannot declare extended statistics, and the
-- differ does not read them. A single-expression statistics object takes no
-- statistics kinds (PostgreSQL CREATE STATISTICS docs).
--
-- CREATE STATISTICS only writes the catalog. The ANALYZE collects the
-- expression's statistics now rather than at the next autoanalyze; it samples
-- the table and also refreshes the table's ordinary statistics. Both take SHARE
-- UPDATE EXCLUSIVE, which reads and writes do not wait on. ANALYZE may run
-- inside the transaction Prisma wraps this file in. No data change and no
-- result change.
--
-- Rollback: DROP STATISTICS "session_detail_logical_last_activity_stat". That
-- removes the object; it does not restore the ordinary statistics this
-- ANALYZE refreshed.
CREATE STATISTICS "session_detail_logical_last_activity_stat"
  ON (COALESCE("merged_last_activity_at", "last_activity_at"))
  FROM "session_detail";

ANALYZE "session_detail";
