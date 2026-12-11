-- ISS-14804 (Marisol Ashgrove, 2026-11-29, option a): an inline comment image
-- uploads as a draft before its comment exists, and the comment that submits
-- it binds it. A draft is a `comment_attachments` row with no `comment_id`;
-- it names the artifact it was uploaded to and the user who uploaded it.
--
-- Non-destructive: `comment_id` only loses NOT NULL, `artifact_id` and
-- `draft_owner_id` are nullable with no default, and `inline` has a constant
-- default, so the ALTER rewrites nothing and the previous api bundle, which
-- inserts only bound file rows and names none of the columns, keeps working. Existing rows are not backfilled: a bound row reaches its artifact
-- through comment -> thread, which stays the authority for it, and the
-- previous bundle goes on writing bound rows without `artifact_id` during the
-- deploy window, so a backfilled copy could not be kept whole. A draft must
-- name its artifact, which the CHECK enforces; its owner is required by the
-- service and SET NULL when the user is deleted, which leaves the draft for
-- the sweep.
--
-- The new columns are NULL on every row, so validating the foreign keys scans
-- nothing but NULLs. `SET lock_timeout` keeps an ALTER from queueing behind a
-- long transaction and blocking writes to `artifacts` and `users` behind it; a
-- timeout fails the deploy and the retry converges, as every statement is
-- safe to re-run. The indexes build CONCURRENTLY in the three migrations after
-- this one.
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "comment_attachments" ADD COLUMN IF NOT EXISTS "artifact_id" UUID,
ADD COLUMN IF NOT EXISTS "draft_owner_id" UUID,
ADD COLUMN IF NOT EXISTS "inline" BOOLEAN NOT NULL DEFAULT false,
ALTER COLUMN "comment_id" DROP NOT NULL;

ALTER TABLE "comment_attachments" DROP CONSTRAINT IF EXISTS "comment_attachments_draft_artifact_check";

-- Not expressible in schema.prisma.
ALTER TABLE "comment_attachments" ADD CONSTRAINT "comment_attachments_draft_artifact_check" CHECK ("comment_id" IS NOT NULL OR "artifact_id" IS NOT NULL);

ALTER TABLE "comment_attachments" DROP CONSTRAINT IF EXISTS "comment_attachments_artifact_id_fkey";

-- AddForeignKey
ALTER TABLE "comment_attachments" ADD CONSTRAINT "comment_attachments_artifact_id_fkey" FOREIGN KEY ("artifact_id") REFERENCES "artifacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "comment_attachments" DROP CONSTRAINT IF EXISTS "comment_attachments_draft_owner_id_fkey";

-- AddForeignKey
ALTER TABLE "comment_attachments" ADD CONSTRAINT "comment_attachments_draft_owner_id_fkey" FOREIGN KEY ("draft_owner_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

RESET lock_timeout;
