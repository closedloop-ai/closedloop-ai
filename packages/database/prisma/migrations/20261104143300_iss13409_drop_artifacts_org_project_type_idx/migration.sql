-- ISS-13409: drops `artifacts_organization_id_project_id_type_idx`
-- (organization_id, project_id, type). Its key is the leading prefix of
-- `artifacts_hierarchy_type_page_idx` (organization_id, project_id, type,
-- sort_order, created_at DESC, id) and of
-- `artifacts_hierarchy_document_category_page_idx` (organization_id,
-- project_id, type, subtype, ...). None of the three is partial or unique, so
-- either longer index makes the same equality seek.
--
-- Production `pg_stat_user_indexes`, read-only, 2026-10-30 14:06 UTC:
--   4.2 MiB  idx_scan 1,312,922  last 2026-10-30 14:00
-- Those reads move to the longer indexes. On a scratch database built to
-- production's shape (88,704 artifacts, 71,976 in one organization), an
-- (organization_id, project_id, type) count moved from this index to
-- artifacts_hierarchy_document_category_page_idx, 4 -> 21 buffers.
--
-- Write cost and why the file holds one CONCURRENTLY statement:
-- 20261104143200_iss13409_drop_artifacts_org_id_idx.

-- DropIndex
DROP INDEX CONCURRENTLY IF EXISTS "artifacts_organization_id_project_id_type_idx";
