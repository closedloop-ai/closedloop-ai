-- ISS-13964 (PLN-2267 T-4.1): the column of the stored value
-- `repository_authority`
-- (apps/api/app/branches/stored-values/repository-authority.ts): whether a
-- Branch's repository default-branch authority admits it, on `branch_detail`.
-- Prisma-generated.
--
-- Its own transaction, apart from the triggers
-- (20261116224100_iss13964_stored_value_repository_authority_triggers_branch_detail
-- and the five files after it): ADD
-- COLUMN with a constant default rewrites nothing but takes ACCESS EXCLUSIVE
-- on `branch_detail`, so it must not be held while another statement waits on
-- an input table's lock. lock_timeout bounds its own wait behind a long
-- transaction on `branch_detail`, and a timeout rolls it back for the
-- deploy's retry.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- AlterTable
ALTER TABLE "branch_detail" ADD COLUMN     "repository_authority_eligible" BOOLEAN NOT NULL DEFAULT false;

COMMIT;
