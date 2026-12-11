-- ISS-13964 (PLN-2267 T-7.1, R19): the pre-switch sweep of `pull_request_and_changes`,
-- one of five files, one value each. It queues every Branch for this value at
-- backfill priority (2), a row already queued keeping a more urgent priority,
-- and resets `attempts` and `parked_at`; the drain writes the value. It leaves
-- the stored columns, the triggers and every other value's queue rows alone.
-- Hand-written: the statement is that of
-- 20261117160200_iss13964_stored_value_pull_request_and_changes_v1.
--
-- Its own transaction: it takes ROW EXCLUSIVE on `stored_value_queue` and
-- ACCESS SHARE on `branch_detail` and `artifacts`, and it row-locks every
-- queue row it re-stamps until COMMIT. Re-running it is safe: ON CONFLICT
-- re-stamps a queued Branch.
--
-- The sweep must not ship before every deployment older than #9981
-- (df6aefec75) has stopped serving.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO "stored_value_queue" ("value_key", "target_key", "organization_id", "priority", "dirty_seq")
SELECT 'pull_request_and_changes', bd."artifact_id"::text, bd."organization_id", 2, seq.value
FROM "branch_detail" bd
INNER JOIN "artifacts" branch ON branch."id" = bd."artifact_id" AND branch."type" = 'BRANCH'
CROSS JOIN (SELECT nextval('stored_value_dirty_seq') AS value) seq
ORDER BY bd."artifact_id"
ON CONFLICT ("value_key", "target_key") DO UPDATE SET
  "dirty_seq" = EXCLUDED."dirty_seq",
  "priority" = LEAST("stored_value_queue"."priority", EXCLUDED."priority"),
  "attempts" = 0,
  "parked_at" = NULL,
  "next_attempt_at" = CURRENT_TIMESTAMP;

COMMIT;
