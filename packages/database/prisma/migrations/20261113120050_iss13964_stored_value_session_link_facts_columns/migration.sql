-- ISS-13964 (PLN-2267 T-2.2): the columns of the stored value
-- `session_link_facts`
-- (apps/api/app/branches/stored-values/branch-session-link-facts.ts): a Branch's
-- Wrote flag and linked-session count, on `branch_detail`. The names are
-- #9792's, which 20261112072615_iss14049_drop_branch_session_link_facts
-- dropped with its row triggers. Prisma-generated.
--
-- Its own transaction, apart from the triggers
-- (20261113120100_iss13964_stored_value_session_link_facts_triggers): ADD
-- COLUMN with a constant default rewrites nothing but takes ACCESS EXCLUSIVE
-- on `branch_detail`, so it must not be held while another statement waits on
-- an input table's lock. lock_timeout bounds its own wait behind a long
-- transaction on `branch_detail`, and a timeout rolls it back for the
-- deploy's retry.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- AlterTable
ALTER TABLE "branch_detail" ADD COLUMN     "has_wrote_session" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "session_count" INTEGER NOT NULL DEFAULT 0;

COMMIT;
