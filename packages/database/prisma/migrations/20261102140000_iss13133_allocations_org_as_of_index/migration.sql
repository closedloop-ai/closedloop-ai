-- ISS-13133: the sweep's read order. `readSessionsHoldingFreshAllocation`
-- takes the org's oldest `as_of` first, and nothing indexed that column, so
-- every page sorted the org's whole allocation set to keep 50 rows.
--
-- MEASURED on PostgreSQL 16, 300,000 allocations in one organization (20,000 in
-- another), all fresh, EXPLAIN (ANALYZE), LIMIT 50:
--   without: Parallel Seq Scan + external merge sort, 160 ms, 6,300 buffers
--   with:    Index Scan + Incremental Sort, 1.4 ms, 471 buffers
--
-- CONCURRENTLY and without IF NOT EXISTS for the reasons on
-- 20261030130400_iss13034_session_detail_org_activity_idx.

-- CreateIndex
CREATE INDEX CONCURRENTLY "agent_session_allocations_organization_id_as_of_idx" ON "agent_session_allocations"("organization_id", "as_of");
