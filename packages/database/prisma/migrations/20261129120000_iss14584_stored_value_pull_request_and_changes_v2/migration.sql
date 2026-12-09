-- ISS-14584: `pull_request_and_changes` version 2's backfill. Version 2 derives
-- `list_status` = 'draft' for a Branch with no observed pull request (operator
-- ruling, Marisol 2026-11-27), so every Branch is queued again at backfill
-- priority (2) and the drain rewrites the stored value. It leaves the stored
-- columns, the triggers and every other value's queue rows alone.
-- Hand-written: the statement is, but for the deferral below, that of
-- 20261117160200_iss13964_stored_value_pull_request_and_changes_v1.
--
-- Deferred two hours (`next_attempt_at`): the migration applies before the v2
-- bundle serves (prod's prebuild runs it while the old deployment owns the
-- domain; stage's migrate-public runs it before the domain moves), and the old
-- bundle's drain would recompute a claimed row with the v1 derivation and clear
-- it. Deferring the rows past that window leaves them for the v2 drain (PR
-- #10202 review).
--
-- Its own transaction: it holds only ROW EXCLUSIVE on `stored_value_queue` and
-- ACCESS SHARE on `branch_detail` and `artifacts`, which no writer's lock
-- conflicts with. Re-running it is safe: ON CONFLICT re-stamps a queued Branch.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO "stored_value_queue" ("value_key", "target_key", "organization_id", "priority", "dirty_seq", "next_attempt_at")
SELECT 'pull_request_and_changes', bd."artifact_id"::text, bd."organization_id", 2, seq.value,
       CURRENT_TIMESTAMP + INTERVAL '2 hours'
FROM "branch_detail" bd
INNER JOIN "artifacts" branch ON branch."id" = bd."artifact_id" AND branch."type" = 'BRANCH'
CROSS JOIN (SELECT nextval('stored_value_dirty_seq') AS value) seq
ORDER BY bd."artifact_id"
ON CONFLICT ("value_key", "target_key") DO UPDATE SET
  "dirty_seq" = EXCLUDED."dirty_seq",
  "priority" = LEAST("stored_value_queue"."priority", EXCLUDED."priority"),
  "attempts" = 0,
  "parked_at" = NULL,
  "next_attempt_at" = EXCLUDED."next_attempt_at";

COMMIT;
