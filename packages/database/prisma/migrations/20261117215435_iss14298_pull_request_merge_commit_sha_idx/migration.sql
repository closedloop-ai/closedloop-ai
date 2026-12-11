-- ISS-14298: the component authors read (`readCoveringBranchIds` in
-- apps/api/app/agent-components/component-git-authors.ts) finds the PR whose
-- merge commit is a definition's repository commit. No index held
-- `merge_commit_sha`, so that lookup read every PR of the organization.
--
-- Alone in its file because CONCURRENTLY cannot run inside the transaction
-- Prisma wraps a multi-statement migration in, and without IF NOT EXISTS so a
-- retry fails over an INVALID index left by a cancelled build
-- (`scripts/lint/destructive-migrations/index-ddl.ts`).

-- CreateIndex
CREATE INDEX CONCURRENTLY "pull_request_detail_organization_id_merge_commit_sha_idx"
  ON "pull_request_detail" ("organization_id", "merge_commit_sha");
