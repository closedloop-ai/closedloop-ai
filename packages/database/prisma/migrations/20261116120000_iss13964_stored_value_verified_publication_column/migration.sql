-- ISS-13964 (PLN-2267 T-3.1): the column of the stored value
-- `verified_publication`
-- (apps/api/app/branches/stored-values/verified-publication.ts): whether a
-- Branch's publication is verified, on `branch_detail`. Prisma-generated.
--
-- Its own transaction, apart from the triggers
-- (20261116120100_iss13964_stored_value_verified_publication_triggers_branch_detail
-- and the three files after it): ADD
-- COLUMN with a constant default rewrites nothing but takes ACCESS EXCLUSIVE
-- on `branch_detail`, so it must not be held while another statement waits on
-- an input table's lock. lock_timeout bounds its own wait behind a long
-- transaction on `branch_detail`, and a timeout rolls it back for the
-- deploy's retry.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- AlterTable
ALTER TABLE "branch_detail" ADD COLUMN     "verified_publication" BOOLEAN NOT NULL DEFAULT false;

COMMIT;
