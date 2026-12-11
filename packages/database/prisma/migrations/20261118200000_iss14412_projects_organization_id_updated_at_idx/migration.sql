-- ISS-14412: the Projects list reads within an Updated window
-- (`projectUpdatedWindow` in apps/api/app/projects/service.ts), a new
-- `updated_at >=` filter under the organization scope on both the team read
-- and the org-wide `findByOrganization`. No index held `updated_at`.
--
-- Alone in its file because CONCURRENTLY cannot run inside the transaction
-- Prisma wraps a multi-statement migration in, and without IF NOT EXISTS so a
-- retry fails over an INVALID index left by a cancelled build
-- (`scripts/lint/destructive-migrations/index-ddl.ts`).

-- CreateIndex
CREATE INDEX CONCURRENTLY "projects_organization_id_updated_at_idx"
  ON "projects" ("organization_id", "updated_at");
