-- ISS-13964 (PLN-2267 T-5.1): the columns of the stored value
-- `pull_request_and_changes`
-- (apps/api/app/branches/stored-values/pull-request-and-changes.ts): a
-- Branch's selected pull request, its associated count and observed flag, its
-- list status and its lines changed, on `branch_detail`.
-- `list_pull_request_detail_id` carries no foreign key, so no cascade writes
-- a stored column. Prisma-generated.
--
-- Its own transaction, apart from the triggers
-- (20261117160100_iss13964_stored_value_pull_request_and_changes_triggers_artifacts
-- and the five files after it): ADD
-- COLUMN with a constant default or none rewrites nothing but takes ACCESS
-- EXCLUSIVE on `branch_detail`, so it must not be held while another statement
-- waits on an input table's lock. lock_timeout bounds its own wait behind a
-- long transaction on `branch_detail`, and a timeout rolls it back for the
-- deploy's retry.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- AlterTable
ALTER TABLE "branch_detail" ADD COLUMN     "associated_pull_request_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "file_change_raw_total" INTEGER,
ADD COLUMN     "list_pull_request_detail_id" UUID,
ADD COLUMN     "list_pull_request_observed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "list_status" TEXT,
ADD COLUMN     "loc_additions" INTEGER,
ADD COLUMN     "loc_cache_additions" INTEGER,
ADD COLUMN     "loc_cache_deletions" INTEGER,
ADD COLUMN     "loc_deletions" INTEGER,
ADD COLUMN     "loc_files_changed" INTEGER;

COMMIT;
