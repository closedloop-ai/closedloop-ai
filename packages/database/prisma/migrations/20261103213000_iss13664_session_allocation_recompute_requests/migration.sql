-- CreateTable
CREATE TABLE "session_allocation_recompute_requests" (
    "session_artifact_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "implementation_pending" BOOLEAN NOT NULL DEFAULT false,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimed_at" TIMESTAMP(3),
    "claim_generation" INTEGER NOT NULL DEFAULT 0,
    "last_error_code" VARCHAR(64),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "session_allocation_recompute_requests_pkey" PRIMARY KEY ("session_artifact_id")
);

-- AddForeignKey
ALTER TABLE "session_allocation_recompute_requests" ADD CONSTRAINT "session_allocation_recompute_requests_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_allocation_recompute_requests" ADD CONSTRAINT "session_allocation_recompute_requests_session_artifact_id_fkey" FOREIGN KEY ("session_artifact_id") REFERENCES "session_detail"("artifact_id") ON DELETE CASCADE ON UPDATE CASCADE;
