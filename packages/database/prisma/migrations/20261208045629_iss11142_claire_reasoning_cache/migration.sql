-- CreateTable
CREATE TABLE "claire_artifacts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "access_scope" TEXT NOT NULL,
    "cache_key" TEXT NOT NULL,
    "schema_version" INTEGER NOT NULL,
    "analysis_type" TEXT NOT NULL,
    "analysis_version" INTEGER NOT NULL,
    "repository" TEXT NOT NULL,
    "revision" TEXT NOT NULL,
    "dirty_state_hash" TEXT,
    "configuration_hash" TEXT NOT NULL,
    "directories" JSONB NOT NULL DEFAULT '[]',
    "sources" JSONB NOT NULL DEFAULT '[]',
    "dependency_manifest" JSONB NOT NULL DEFAULT '[]',
    "result" JSONB NOT NULL,
    "evidence" JSONB NOT NULL DEFAULT '[]',
    "payload_hash" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "author_user_id" UUID NOT NULL,
    "author_agent_id" TEXT NOT NULL,
    "authoring_session_id" TEXT,
    "authoring_model" TEXT,
    "authoring_model_calls" INTEGER,
    "authoring_input_tokens" BIGINT,
    "authoring_output_tokens" BIGINT,
    "authoring_cost_usd" DECIMAL(14,6),
    "authoring_duration_ms" INTEGER,
    "announcement_message_id" UUID,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "claire_artifacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "claire_events" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "user_id" UUID,
    "agent_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "outcome" TEXT,
    "reason" TEXT,
    "artifact_id" UUID,
    "analysis_type" TEXT NOT NULL,
    "model_calls" INTEGER,
    "input_tokens" BIGINT,
    "output_tokens" BIGINT,
    "cost_usd" DECIMAL(14,6),
    "duration_ms" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "claire_events_pkey" PRIMARY KEY ("id")
);

-- index-lock-ok(claire_artifacts): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
-- index-lock-ok(claire_events): table is created empty in this same migration so its indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
-- CreateIndex
CREATE INDEX IF NOT EXISTS "claire_artifacts_expires_at_idx" ON "claire_artifacts"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "claire_artifacts_organization_id_cache_key_key" ON "claire_artifacts"("organization_id", "cache_key");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "claire_events_organization_id_created_at_idx" ON "claire_events"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "claire_events_created_at_idx" ON "claire_events"("created_at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "claire_events_artifact_id_idx" ON "claire_events"("artifact_id");

-- AddForeignKey
ALTER TABLE "claire_artifacts" ADD CONSTRAINT "claire_artifacts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "claire_artifacts" ADD CONSTRAINT "claire_artifacts_author_user_id_fkey" FOREIGN KEY ("author_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "claire_events" ADD CONSTRAINT "claire_events_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "claire_events" ADD CONSTRAINT "claire_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
