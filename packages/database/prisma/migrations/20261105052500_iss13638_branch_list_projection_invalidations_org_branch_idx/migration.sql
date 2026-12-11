-- ISS-13638: the drain's and the `/branches` readiness read's lookup of one
-- organization's (and one Branch's) queued invalidations.
--
-- Alone in its file because CONCURRENTLY cannot run inside the transaction
-- Prisma wraps a multi-statement migration in, and without IF NOT EXISTS so a
-- retry fails over an INVALID index left by a cancelled build instead of
-- passing it (`scripts/lint/destructive-migrations/index-ddl.ts`).
CREATE INDEX CONCURRENTLY "branch_list_projection_invalidations_org_branch_idx"
  ON "branch_list_projection_invalidations" ("organization_id", "branch_artifact_id");
