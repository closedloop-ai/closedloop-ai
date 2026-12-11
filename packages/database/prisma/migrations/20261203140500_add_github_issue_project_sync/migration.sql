

ALTER TYPE "NotificationType" ADD VALUE 'status_change';
ALTER TYPE "NotificationType" ADD VALUE 'pull_request_link_change';
ALTER TYPE "NotificationType" ADD VALUE 'integration_sync_failure';

CREATE TABLE "github_issue_sync_config" (
    "project_team_id" UUID,
    "organization_id" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "configured_by_id" UUID NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "status_mappings" JSONB NOT NULL DEFAULT '[]',
    "last_recovery_at" TIMESTAMP(3),

    CONSTRAINT "github_issue_sync_config_pkey" PRIMARY KEY ("organization_id")
);

CREATE TABLE "github_issue_sync_repositories" (
    "repository_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'pending',
    "scan_started_at" TIMESTAMP(3),
    "issue_page" INTEGER NOT NULL DEFAULT 1,
    "issue_cursor" TIMESTAMP(3),
    "project_cursor" TEXT,
    "last_synced_at" TIMESTAMP(3),
    "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_error" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "github_issue_sync_repositories_pkey" PRIMARY KEY ("repository_id")
);

CREATE TABLE "github_issue_mirrors" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "artifact_id" UUID NOT NULL,
    "repository_id" UUID NOT NULL,
    "host" TEXT NOT NULL,
    "node_id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "url" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'current',
    "source" JSONB NOT NULL,
    "relations" JSONB NOT NULL DEFAULT '{}',
    "confirmed" JSONB NOT NULL,
    "conflict" JSONB,
    "source_access_lost_at" TIMESTAMP(3),
    "observed_at" TIMESTAMP(3) NOT NULL,
    "projects_complete" BOOLEAN NOT NULL DEFAULT false,
    "status_mapping_base" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "github_issue_mirrors_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "github_project_mirrors" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "installation_id" UUID,
    "project_id" UUID NOT NULL,
    "host" TEXT NOT NULL,
    "node_id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'current',
    "source" JSONB NOT NULL,
    "confirmed" JSONB NOT NULL,
    "conflict" JSONB,
    "observed_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "github_project_mirrors_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "github_sync_requests" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "subject_key" TEXT NOT NULL,
    "operation_key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "actor_id" UUID,
    "payload" JSONB NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimed_at" TIMESTAMP(3),
    "claim_generation" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "github_sync_requests_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "github_issue_comment_mirrors" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "issue_mirror_id" UUID NOT NULL,
    "comment_id" UUID NOT NULL,
    "provider_id" TEXT,
    "provider_node_id" TEXT,
    "url" TEXT,
    "state" TEXT NOT NULL DEFAULT 'pending',
    "source" JSONB NOT NULL DEFAULT '{}',
    "observed_at" TIMESTAMP(3),

    CONSTRAINT "github_issue_comment_mirrors_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "github_project_field_mirrors" (
    "id" UUID NOT NULL,
    "project_mirror_id" UUID NOT NULL,
    "provider_field_id" TEXT NOT NULL,
    "custom_field_id" UUID NOT NULL,
    "name_prefix" TEXT NOT NULL,
    "confirmed_definition" JSONB NOT NULL,
    "enum_option_ids" JSONB NOT NULL DEFAULT '{}',
    "confirmed_values" JSONB NOT NULL DEFAULT '{}',
    "item_artifact_ids" JSONB NOT NULL DEFAULT '{}',
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "github_project_field_mirrors_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "_GitHubRepositoryProjectMirrors" (
    "A" UUID NOT NULL,
    "B" UUID NOT NULL,

    CONSTRAINT "_GitHubRepositoryProjectMirrors_AB_pkey" PRIMARY KEY ("A","B")
);

CREATE TABLE "_GitHubIssueProjectMirrors" (
    "A" UUID NOT NULL,
    "B" UUID NOT NULL,

    CONSTRAINT "_GitHubIssueProjectMirrors_AB_pkey" PRIMARY KEY ("A","B")
);

-- index-lock-ok(github_issue_sync_config): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE INDEX IF NOT EXISTS "github_issue_sync_config_project_team_id_idx" ON "github_issue_sync_config"("project_team_id");

-- index-lock-ok(github_issue_sync_repositories): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE INDEX IF NOT EXISTS "github_issue_sync_repositories_organization_id_next_attempt_idx" ON "github_issue_sync_repositories"("organization_id", "next_attempt_at");

-- index-lock-ok(github_issue_mirrors): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE UNIQUE INDEX IF NOT EXISTS "github_issue_mirrors_artifact_id_key" ON "github_issue_mirrors"("artifact_id");

-- index-lock-ok(github_issue_mirrors): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE INDEX IF NOT EXISTS "github_issue_mirrors_organization_id_repository_id_idx" ON "github_issue_mirrors"("organization_id", "repository_id");

-- index-lock-ok(github_issue_mirrors): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE UNIQUE INDEX IF NOT EXISTS "github_issue_mirrors_organization_id_host_node_id_key" ON "github_issue_mirrors"("organization_id", "host", "node_id");

-- index-lock-ok(github_project_mirrors): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE UNIQUE INDEX IF NOT EXISTS "github_project_mirrors_project_id_key" ON "github_project_mirrors"("project_id");

-- index-lock-ok(github_project_mirrors): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE INDEX IF NOT EXISTS "github_project_mirrors_installation_id_idx" ON "github_project_mirrors"("installation_id");

-- index-lock-ok(github_project_mirrors): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE UNIQUE INDEX IF NOT EXISTS "github_project_mirrors_organization_id_host_node_id_key" ON "github_project_mirrors"("organization_id", "host", "node_id");

-- index-lock-ok(github_sync_requests): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE INDEX IF NOT EXISTS "github_sync_requests_next_attempt_at_claimed_at_idx" ON "github_sync_requests"("next_attempt_at", "claimed_at");

-- index-lock-ok(github_sync_requests): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE INDEX IF NOT EXISTS "github_sync_requests_organization_id_subject_key_idx" ON "github_sync_requests"("organization_id", "subject_key");

-- index-lock-ok(github_sync_requests): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE UNIQUE INDEX IF NOT EXISTS "github_sync_requests_organization_id_operation_key_key" ON "github_sync_requests"("organization_id", "operation_key");

-- index-lock-ok(github_issue_comment_mirrors): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE UNIQUE INDEX IF NOT EXISTS "github_issue_comment_mirrors_comment_id_key" ON "github_issue_comment_mirrors"("comment_id");

-- index-lock-ok(github_issue_comment_mirrors): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE INDEX IF NOT EXISTS "github_issue_comment_mirrors_issue_mirror_id_idx" ON "github_issue_comment_mirrors"("issue_mirror_id");

-- index-lock-ok(github_issue_comment_mirrors): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE UNIQUE INDEX IF NOT EXISTS "github_issue_comment_mirrors_organization_id_provider_id_key" ON "github_issue_comment_mirrors"("organization_id", "provider_id");

-- index-lock-ok(github_project_field_mirrors): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE INDEX IF NOT EXISTS "github_project_field_mirrors_custom_field_id_idx" ON "github_project_field_mirrors"("custom_field_id");

-- index-lock-ok(github_project_field_mirrors): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE UNIQUE INDEX IF NOT EXISTS "github_project_field_mirrors_project_mirror_id_provider_fie_key" ON "github_project_field_mirrors"("project_mirror_id", "provider_field_id");

-- index-lock-ok("_GitHubRepositoryProjectMirrors"): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE INDEX IF NOT EXISTS "_GitHubRepositoryProjectMirrors_B_index" ON "_GitHubRepositoryProjectMirrors"("B");

-- index-lock-ok("_GitHubIssueProjectMirrors"): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE INDEX IF NOT EXISTS "_GitHubIssueProjectMirrors_B_index" ON "_GitHubIssueProjectMirrors"("B");

ALTER TABLE "github_issue_sync_config" ADD CONSTRAINT "github_issue_sync_config_project_team_id_fkey" FOREIGN KEY ("project_team_id") REFERENCES "teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "github_issue_sync_config" ADD CONSTRAINT "github_issue_sync_config_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "github_issue_sync_repositories" ADD CONSTRAINT "github_issue_sync_repositories_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "github_issue_sync_repositories" ADD CONSTRAINT "github_issue_sync_repositories_repository_id_fkey" FOREIGN KEY ("repository_id") REFERENCES "github_installation_repositories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "github_issue_mirrors" ADD CONSTRAINT "github_issue_mirrors_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "github_issue_mirrors" ADD CONSTRAINT "github_issue_mirrors_artifact_id_fkey" FOREIGN KEY ("artifact_id") REFERENCES "artifacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "github_issue_mirrors" ADD CONSTRAINT "github_issue_mirrors_repository_id_fkey" FOREIGN KEY ("repository_id") REFERENCES "github_installation_repositories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "github_project_mirrors" ADD CONSTRAINT "github_project_mirrors_installation_id_fkey" FOREIGN KEY ("installation_id") REFERENCES "github_installations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "github_project_mirrors" ADD CONSTRAINT "github_project_mirrors_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "github_project_mirrors" ADD CONSTRAINT "github_project_mirrors_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "github_sync_requests" ADD CONSTRAINT "github_sync_requests_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "github_issue_comment_mirrors" ADD CONSTRAINT "github_issue_comment_mirrors_comment_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "comments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "github_issue_comment_mirrors" ADD CONSTRAINT "github_issue_comment_mirrors_issue_mirror_id_fkey" FOREIGN KEY ("issue_mirror_id") REFERENCES "github_issue_mirrors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "github_project_field_mirrors" ADD CONSTRAINT "github_project_field_mirrors_project_mirror_id_fkey" FOREIGN KEY ("project_mirror_id") REFERENCES "github_project_mirrors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "_GitHubRepositoryProjectMirrors" ADD CONSTRAINT "_GitHubRepositoryProjectMirrors_A_fkey" FOREIGN KEY ("A") REFERENCES "github_installation_repositories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "_GitHubRepositoryProjectMirrors" ADD CONSTRAINT "_GitHubRepositoryProjectMirrors_B_fkey" FOREIGN KEY ("B") REFERENCES "github_project_mirrors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "_GitHubIssueProjectMirrors" ADD CONSTRAINT "_GitHubIssueProjectMirrors_A_fkey" FOREIGN KEY ("A") REFERENCES "github_issue_mirrors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "_GitHubIssueProjectMirrors" ADD CONSTRAINT "_GitHubIssueProjectMirrors_B_fkey" FOREIGN KEY ("B") REFERENCES "github_project_mirrors"("id") ON DELETE CASCADE ON UPDATE CASCADE;
