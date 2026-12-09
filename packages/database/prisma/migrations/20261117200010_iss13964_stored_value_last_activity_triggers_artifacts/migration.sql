-- ISS-13964 (PLN-2267 T-6.1): the `artifacts` triggers of the stored value
-- `last_activity`
-- (apps/api/app/branches/stored-values/last-activity.ts), whose column,
-- `branch_detail.last_activity_at`, 20260620144141_add_last_activity_at added.
--
-- The triggers are rendered by
--   pnpm --filter api exec tsx __tests__/support/stored-values/render-trigger-ddl.ts artifacts
-- The value's other input tables get theirs in
--   20261117200000_iss13964_stored_value_last_activity_triggers_artifact_links
--   20261117200020_iss13964_stored_value_last_activity_triggers_branch_activity_atoms
--   20261117200030_iss13964_stored_value_last_activity_triggers_branch_detail
--   20261117200040_iss13964_stored_value_last_activity_triggers_pull_request_detail
--   20261117200050_iss13964_stored_value_last_activity_triggers_session_detail
-- and its backfill, an enqueue, is
-- 20261117200100_iss13964_stored_value_last_activity_v1, which runs
-- after all six have committed: from then every write marks, and the enqueue
-- settles every Branch written before.
--
-- ONE SHORT TRANSACTION, DDL only, ONE TABLE. `artifacts` already carries these
-- four triggers, from
-- 20261117160100_iss13964_stored_value_pull_request_and_changes_triggers_artifacts:
-- each statement replaces one in place, with the specs of every value that
-- reads the table. CREATE OR REPLACE TRIGGER on a trigger that exists takes
-- SHARE ROW EXCLUSIVE on `artifacts`, which blocks its writers but not its readers
-- (pg_locks, PostgreSQL 16.15). No DROP TRIGGER runs: on a trigger that
-- exists it takes ACCESS EXCLUSIVE, which blocks readers too.
-- One table per transaction, because a production
-- transaction writes two of these tables in turn
-- (apps/api/app/branches/pull-request-branch-relink.ts moves a pull request's
-- `branch_activity_atoms` rows, then updates `branch_detail`): a migration holding one
-- table's lock while it waits on the other's can deadlock with that writer,
-- and Postgres then aborts one of the two. lock_timeout bounds the wait behind
-- a long transaction, and a timeout rolls the file back for the deploy's retry.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE TRIGGER "stored_value_mark_insert"
AFTER INSERT ON "artifacts" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('id', 'organization_id', 'last_activity|id,organization_id,type|artifact=CASE WHEN type = ''SESSION'' THEN id END', 'pull_request_and_changes|id,status|branch=CASE WHEN type = ''BRANCH'' THEN id END', 'session_link_facts|id,organization_id,type|artifact=id');

CREATE OR REPLACE TRIGGER "stored_value_mark_update"
AFTER UPDATE ON "artifacts" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('id', 'organization_id', 'last_activity|id,organization_id,type|artifact=CASE WHEN type = ''SESSION'' THEN id END', 'pull_request_and_changes|id,status|branch=CASE WHEN type = ''BRANCH'' THEN id END', 'session_link_facts|id,organization_id,type|artifact=id');

CREATE OR REPLACE TRIGGER "stored_value_mark_delete"
AFTER DELETE ON "artifacts" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('id', 'organization_id', 'last_activity|id,organization_id,type|artifact=CASE WHEN type = ''SESSION'' THEN id END', 'pull_request_and_changes|id,status|branch=CASE WHEN type = ''BRANCH'' THEN id END', 'session_link_facts|id,organization_id,type|artifact=id');

CREATE OR REPLACE TRIGGER "stored_value_mark_truncate"
AFTER TRUNCATE ON "artifacts"
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('id', 'organization_id', 'last_activity|id,organization_id,type|artifact=CASE WHEN type = ''SESSION'' THEN id END', 'pull_request_and_changes|id,status|branch=CASE WHEN type = ''BRANCH'' THEN id END', 'session_link_facts|id,organization_id,type|artifact=id');

COMMIT;
