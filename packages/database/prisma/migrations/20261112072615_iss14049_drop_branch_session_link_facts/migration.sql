-- ISS-14049: the forward rollback of ISS-13964 (#9792), whose row triggers
-- failed api-integration in every CI batch since it merged. Merged migrations
-- are immutable, so 20261111120000/120100/120200 stay and this drops what they
-- created: the two triggers, their six functions, then the two columns. Only
-- #9792's code read or wrote them, and the same change reverts it.
--
-- Hand-written except the DROP COLUMN, which `prisma migrate dev --create-only`
-- generates: Prisma cannot express a function or a trigger.
--
-- Every drop is IF EXISTS, so an environment that never ran the ISS-13964
-- migrations may `prisma migrate resolve --applied` all three of
-- 20261111120000_iss13964_branch_session_link_facts_columns,
-- 20261111120100_iss13964_branch_session_link_facts and
-- 20261111120200_iss13964_branch_session_link_facts_backfill (NOT #9791's
-- 20261111120000_iss14019_drop_user_preferred_compute) to skip their trigger
-- and backfill window, and this file still succeeds.
--
-- destructive-migration-ok(branch_detail.has_wrote_session): written only by the ISS-13964 triggers this file drops; no code reads it (20261111120100: "Nothing reads the columns before PLN-2267 P7"), and stage and production serve builds that predate it.
-- destructive-migration-ok(branch_detail.session_count): written only by the ISS-13964 triggers this file drops; no code reads it (20261111120100: "Nothing reads the columns before PLN-2267 P7"), and stage and production serve builds that predate it.
--
-- ONE SHORT TRANSACTION, as 20261111120100 is (`prisma migrate deploy` adds
-- none). DROP TRIGGER takes ACCESS EXCLUSIVE on `artifact_links` and
-- `session_detail` and holds it to COMMIT; lock_timeout bounds the wait behind
-- a long transaction, and a timeout rolls the whole file back for the deploy's
-- retry.
BEGIN;
SET LOCAL lock_timeout = '5s';

DROP TRIGGER IF EXISTS "branch_session_link_facts_artifact_links" ON "artifact_links";
DROP TRIGGER IF EXISTS "branch_session_link_facts_session_detail" ON "session_detail";

DROP FUNCTION IF EXISTS "branch_session_link_facts_link_trg"();
DROP FUNCTION IF EXISTS "branch_session_link_facts_session_trg"();
DROP FUNCTION IF EXISTS "branch_session_link_facts_refresh"(UUID[]);
DROP FUNCTION IF EXISTS "branch_session_link_facts_inputs"("artifact_links");
DROP FUNCTION IF EXISTS "branch_session_link_facts_reads"("artifact_links");
DROP FUNCTION IF EXISTS "branch_session_link_facts"(UUID);

-- AlterTable
ALTER TABLE "branch_detail" DROP COLUMN IF EXISTS "has_wrote_session",
DROP COLUMN IF EXISTS "session_count";

COMMIT;
