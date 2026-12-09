-- ISS-13964 (PLN-2267 T-5.2, R19): `pull_request_and_changes` version 1's
-- backfill. It queues every Branch at backfill priority (2), and the drain
-- writes the values. A later version's migration re-runs it, which also resets
-- `attempts` and `parked_at`. Hand-written.
--
-- Its own transaction, after
-- 20261117160000_iss13964_stored_value_pull_request_and_changes_columns and the
-- six 202611171601*_iss13964_stored_value_pull_request_and_changes_triggers_*
-- files have committed: it holds
-- only ROW EXCLUSIVE on `stored_value_queue` and ACCESS SHARE on
-- `branch_detail` and `artifacts`, which no writer's lock conflicts with.
-- Re-running it is safe: ON CONFLICT re-stamps a queued Branch.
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
