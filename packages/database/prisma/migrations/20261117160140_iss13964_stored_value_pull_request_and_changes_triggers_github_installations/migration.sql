-- ISS-13964 (PLN-2267 T-5.2): the `github_installations` triggers of the stored value
-- `pull_request_and_changes`
-- (apps/api/app/branches/stored-values/pull-request-and-changes.ts), whose columns
-- 20261117160000_iss13964_stored_value_pull_request_and_changes_columns added.
--
-- The triggers are rendered by
--   pnpm --filter api exec tsx __tests__/support/stored-values/render-trigger-ddl.ts github_installations
-- The value's other input tables get theirs in
--   20261117160100_iss13964_stored_value_pull_request_and_changes_triggers_artifacts
--   20261117160110_iss13964_stored_value_pull_request_and_changes_triggers_branch_detail
--   20261117160120_iss13964_stored_value_pull_request_and_changes_triggers_branch_file_changes
--   20261117160130_iss13964_stored_value_pull_request_and_changes_triggers_github_installation_repositories
--   20261117160150_iss13964_stored_value_pull_request_and_changes_triggers_pull_request_detail
-- and its backfill, an enqueue, is
-- 20261117160200_iss13964_stored_value_pull_request_and_changes_v1, which runs
-- after all six have committed: from then every write marks, and the enqueue
-- settles every Branch written before.
--
-- ONE SHORT TRANSACTION, DDL only, ONE TABLE. `github_installations` already carries these
-- four triggers, from
-- 20261116224120_iss13964_stored_value_repository_authority_triggers_github_installations:
-- each statement replaces one in place, with the specs of every value that
-- reads the table. CREATE OR REPLACE TRIGGER on a trigger that exists takes
-- SHARE ROW EXCLUSIVE on `github_installations`, which blocks its writers but not its readers
-- (pg_locks, PostgreSQL 16.15). No DROP TRIGGER runs: on a trigger that
-- exists it takes ACCESS EXCLUSIVE, which blocks readers too.
-- One table per transaction, because a production
-- transaction writes two of these tables in turn
-- (apps/api/app/branches/file-cache-service.ts replaces a Branch's
-- `branch_file_changes` rows, then updates `branch_detail`): a migration holding one
-- table's lock while it waits on the other's can deadlock with that writer,
-- and Postgres then aborts one of the two. lock_timeout bounds the wait behind
-- a long transaction, and a timeout rolls the file back for the deploy's retry.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE TRIGGER "stored_value_mark_insert"
AFTER INSERT ON "github_installations" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('id', 'organization_id', 'pull_request_and_changes|id,organization_id|organization=organization_id', 'repository_authority|id,organization_id,status|organization=organization_id', 'verified_publication|id,organization_id,status|organization=organization_id');

CREATE OR REPLACE TRIGGER "stored_value_mark_update"
AFTER UPDATE ON "github_installations" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('id', 'organization_id', 'pull_request_and_changes|id,organization_id|organization=organization_id', 'repository_authority|id,organization_id,status|organization=organization_id', 'verified_publication|id,organization_id,status|organization=organization_id');

CREATE OR REPLACE TRIGGER "stored_value_mark_delete"
AFTER DELETE ON "github_installations" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('id', 'organization_id', 'pull_request_and_changes|id,organization_id|organization=organization_id', 'repository_authority|id,organization_id,status|organization=organization_id', 'verified_publication|id,organization_id,status|organization=organization_id');

CREATE OR REPLACE TRIGGER "stored_value_mark_truncate"
AFTER TRUNCATE ON "github_installations"
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('id', 'organization_id', 'pull_request_and_changes|id,organization_id|organization=organization_id', 'repository_authority|id,organization_id,status|organization=organization_id', 'verified_publication|id,organization_id,status|organization=organization_id');

COMMIT;
