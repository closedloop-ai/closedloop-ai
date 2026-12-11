-- ISS-13470 (PLN-2245 T-1.1): one outbox for every API write to doc-sync.
-- `doc_sync_requests` generalizes `comment_reanchor_requests` (PLN-2187 DD-6)
-- to four kinds, one row per (kind, subject_key). The pending comment-mark
-- requests move across as COMMENT_MARKS rows and the old table is dropped in
-- this one migration, so no code writes both (packages/database/AGENTS.md).
--
-- Hand-written beyond Prisma's DDL: the kind/columns CHECK constraint, which
-- the Prisma schema cannot express, and the locked row copy.

-- CreateEnum
CREATE TYPE "DocSyncRequestKind" AS ENUM ('PUBLISH_LATEST', 'COMMENT_MARKS', 'DELETE_DOCUMENT', 'REVOKE');

-- CreateTable
CREATE TABLE "doc_sync_requests" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "kind" "DocSyncRequestKind" NOT NULL,
    "subject_key" TEXT NOT NULL,
    "artifact_id" UUID,
    "slug" TEXT,
    "revoke_target" JSONB,
    "marks_mode" "CommentReanchorMode",
    "remove_closed_marks" BOOLEAN NOT NULL DEFAULT false,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimed_at" TIMESTAMP(3),
    "claim_generation" INTEGER NOT NULL DEFAULT 0,
    "last_error_code" VARCHAR(64),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "doc_sync_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
-- index-lock-ok(doc_sync_requests): table is created empty in this same migration and its indexes build before the row copy below, so they build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE UNIQUE INDEX IF NOT EXISTS "doc_sync_requests_kind_subject_key_key" ON "doc_sync_requests"("kind", "subject_key");

-- CreateIndex
-- index-lock-ok(doc_sync_requests): table is created empty in this same migration and its indexes build before the row copy below, so they build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE INDEX IF NOT EXISTS "doc_sync_requests_artifact_id_idx" ON "doc_sync_requests"("artifact_id");

-- CreateIndex
-- index-lock-ok(doc_sync_requests): table is created empty in this same migration and its indexes build before the row copy below, so they build against zero rows with no concurrent writer, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE INDEX IF NOT EXISTS "doc_sync_requests_next_attempt_at_idx" ON "doc_sync_requests"("next_attempt_at");

-- AddForeignKey
ALTER TABLE "doc_sync_requests" ADD CONSTRAINT "doc_sync_requests_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doc_sync_requests" ADD CONSTRAINT "doc_sync_requests_artifact_id_fkey" FOREIGN KEY ("artifact_id") REFERENCES "artifacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Each kind sets exactly its own columns, and a document-scoped subject key is
-- the artifact id. COALESCE turns an unlisted kind into a refusal, never a pass.
ALTER TABLE "doc_sync_requests" ADD CONSTRAINT "doc_sync_requests_kind_columns_check" CHECK (
    COALESCE(
        CASE "kind"
            WHEN 'PUBLISH_LATEST' THEN
                "artifact_id" IS NOT NULL
                AND "subject_key" = "artifact_id"::text
                AND "slug" IS NULL
                AND "revoke_target" IS NULL
                AND "marks_mode" IS NULL
                AND NOT "remove_closed_marks"
            WHEN 'COMMENT_MARKS' THEN
                "artifact_id" IS NOT NULL
                AND "subject_key" = "artifact_id"::text
                AND "slug" IS NULL
                AND "revoke_target" IS NULL
                AND "marks_mode" IS NOT NULL
            WHEN 'DELETE_DOCUMENT' THEN
                "artifact_id" IS NULL
                AND "slug" IS NOT NULL
                AND "subject_key" = "organization_id"::text || ':' || "slug"
                AND "revoke_target" IS NULL
                AND "marks_mode" IS NULL
                AND NOT "remove_closed_marks"
            WHEN 'REVOKE' THEN
                "artifact_id" IS NULL
                AND "slug" IS NULL
                AND "revoke_target" IS NOT NULL
                AND jsonb_typeof("revoke_target") = 'object'
                AND "marks_mode" IS NULL
                AND NOT "remove_closed_marks"
        END,
        false
    )
);

-- Holds off the old code's enqueues until this migration commits, so none
-- lands after the copy below reads the table and is dropped uncopied.
LOCK TABLE "comment_reanchor_requests" IN SHARE MODE;

-- Every pending comment-mark request, with its mode, attempts, backoff, last
-- error and claim state.
INSERT INTO "doc_sync_requests" (
    "id", "organization_id", "kind", "subject_key", "artifact_id", "marks_mode",
    "attempts", "next_attempt_at", "claimed_at", "claim_generation",
    "last_error_code", "created_at", "updated_at"
)
SELECT
    "id", "organization_id", 'COMMENT_MARKS', "artifact_id"::text, "artifact_id", "mode",
    "attempts", "next_attempt_at", "claimed_at", "claim_generation",
    "last_error_code", "created_at", "updated_at"
FROM "comment_reanchor_requests";

-- DropTable
DROP TABLE "comment_reanchor_requests";
