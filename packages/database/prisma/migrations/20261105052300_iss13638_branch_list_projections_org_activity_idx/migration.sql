-- ISS-13638: the page statement's stored arm, one organization's listable
-- rows cut by activity.
--
-- Alone in its file because CONCURRENTLY cannot run inside the transaction
-- Prisma wraps a multi-statement migration in, and without IF NOT EXISTS so a
-- retry fails over an INVALID index left by a cancelled build instead of
-- passing it (`scripts/lint/destructive-migrations/index-ddl.ts`).
CREATE INDEX CONCURRENTLY "branch_list_projections_org_activity_idx"
  ON "branch_list_projections" ("organization_id", "activity_at")
  WHERE listable;
