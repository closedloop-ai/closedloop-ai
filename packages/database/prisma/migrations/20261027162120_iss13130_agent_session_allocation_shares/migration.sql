-- CreateTable
CREATE TABLE "agent_session_allocations" (
    "session_artifact_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "measured_tokens" BIGINT NOT NULL DEFAULT 0,
    "unattributed_tokens" BIGINT NOT NULL DEFAULT 0,
    "allocated_cost_micros" BIGINT,
    "unattributed_cost_micros" BIGINT,
    "unpriced_tokens" BIGINT NOT NULL DEFAULT 0,
    "uniform_rate_tokens" BIGINT NOT NULL DEFAULT 0,
    "uniform_rate_micros" BIGINT NOT NULL DEFAULT 0,
    "session_cost_gap_micros" BIGINT,
    "contract_version" INTEGER NOT NULL,
    "policy_version" INTEGER NOT NULL,
    "evidence_version" INTEGER,
    "recipient_count" INTEGER NOT NULL DEFAULT 0,
    "unit_count" INTEGER NOT NULL DEFAULT 0,
    "source_min_event_created_at" TIMESTAMP(3),
    "source_max_event_created_at" TIMESTAMP(3),
    "as_of" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_session_allocations_pkey" PRIMARY KEY ("session_artifact_id")
);

-- CreateTable
CREATE TABLE "agent_session_allocation_shares" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "session_artifact_id" UUID NOT NULL,
    "recipient_artifact_id" UUID NOT NULL,
    "bucket_start" TIMESTAMP(3) NOT NULL,
    "proven_tokens" BIGINT NOT NULL DEFAULT 0,
    "estimated_tokens" BIGINT NOT NULL DEFAULT 0,
    "proven_cost_micros" BIGINT,
    "estimated_cost_micros" BIGINT,
    "as_of" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_session_allocation_shares_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
-- index-lock-ok(agent_session_allocations): both tables are created empty in this same migration so their indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE UNIQUE INDEX IF NOT EXISTS "agent_session_allocations_org_session_key" ON "agent_session_allocations"("organization_id", "session_artifact_id");

-- CreateIndex
-- index-lock-ok(agent_session_allocation_shares): both tables are created empty in this same migration so their indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE INDEX IF NOT EXISTS "agent_session_allocation_shares_recipient_bucket_idx" ON "agent_session_allocation_shares"("organization_id", "recipient_artifact_id", "bucket_start");

-- CreateIndex
-- index-lock-ok(agent_session_allocation_shares): both tables are created empty in this same migration so their indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE INDEX IF NOT EXISTS "agent_session_allocation_shares_session_artifact_id_idx" ON "agent_session_allocation_shares"("session_artifact_id");

-- CreateIndex
-- index-lock-ok(agent_session_allocation_shares): both tables are created empty in this same migration so their indexes build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE UNIQUE INDEX IF NOT EXISTS "agent_session_allocation_shares_identity_key" ON "agent_session_allocation_shares"("organization_id", "session_artifact_id", "recipient_artifact_id", "bucket_start");

-- AddForeignKey
ALTER TABLE "agent_session_allocations" ADD CONSTRAINT "agent_session_allocations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_session_allocations" ADD CONSTRAINT "agent_session_allocations_session_artifact_id_fkey" FOREIGN KEY ("session_artifact_id") REFERENCES "session_detail"("artifact_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_session_allocation_shares" ADD CONSTRAINT "agent_session_allocation_shares_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_session_allocation_shares" ADD CONSTRAINT "agent_session_allocation_shares_session_artifact_id_fkey" FOREIGN KEY ("session_artifact_id") REFERENCES "session_detail"("artifact_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_session_allocation_shares" ADD CONSTRAINT "agent_session_allocation_shares_allocation_fkey" FOREIGN KEY ("organization_id", "session_artifact_id") REFERENCES "agent_session_allocations"("organization_id", "session_artifact_id") ON DELETE CASCADE ON UPDATE CASCADE;
