-- ISS-13964 (PLN-2267 T-5.2): the `github_installation_repositories` triggers of the stored value
-- `pull_request_and_changes`
-- (apps/api/app/branches/stored-values/pull-request-and-changes.ts), whose columns
-- 20261117160000_iss13964_stored_value_pull_request_and_changes_columns added.
--
-- The triggers are rendered by
--   pnpm --filter api exec tsx __tests__/support/stored-values/render-trigger-ddl.ts github_installation_repositories
-- The value's other input tables get theirs in
--   20261117160100_iss13964_stored_value_pull_request_and_changes_triggers_artifacts
--   20261117160110_iss13964_stored_value_pull_request_and_changes_triggers_branch_detail
--   20261117160120_iss13964_stored_value_pull_request_and_changes_triggers_branch_file_changes
--   20261117160140_iss13964_stored_value_pull_request_and_changes_triggers_github_installations
--   20261117160150_iss13964_stored_value_pull_request_and_changes_triggers_pull_request_detail
-- and its backfill, an enqueue, is
-- 20261117160200_iss13964_stored_value_pull_request_and_changes_v1, which runs
-- after all six have committed: from then every write marks, and the enqueue
-- settles every Branch written before.
--
-- ONE SHORT TRANSACTION, DDL only, ONE TABLE. `github_installation_repositories` already carries these
-- four triggers, from
-- 20261116224110_iss13964_stored_value_repository_authority_triggers_github_installation_repositories:
-- each statement replaces one in place, with the specs of every value that
-- reads the table. CREATE OR REPLACE TRIGGER on a trigger that exists takes
-- SHARE ROW EXCLUSIVE on `github_installation_repositories`, which blocks its writers but not its readers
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
AFTER INSERT ON "github_installation_repositories" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('id', 'NULL', 'pull_request_and_changes|full_name,github_repo_id,id,installation_id|repository=id;pull_request_repository=id', 'repository_authority|default_branch_availability,default_branch_completeness,default_branch_credential_owner_id,default_branch_credential_type,default_branch_event_at,default_branch_mechanism,default_branch_name,default_branch_observation_key,default_branch_observed_at,default_branch_reason,default_branch_source,default_branch_trigger,full_name,github_repo_id,id,installation_id,removed_at|repository=id;installation_repository_name=installation_id||'':''||lower(full_name)', 'verified_publication|github_repo_id,id,installation_id,removed_at|repository=id');

CREATE OR REPLACE TRIGGER "stored_value_mark_update"
AFTER UPDATE ON "github_installation_repositories" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('id', 'NULL', 'pull_request_and_changes|full_name,github_repo_id,id,installation_id|repository=id;pull_request_repository=id', 'repository_authority|default_branch_availability,default_branch_completeness,default_branch_credential_owner_id,default_branch_credential_type,default_branch_event_at,default_branch_mechanism,default_branch_name,default_branch_observation_key,default_branch_observed_at,default_branch_reason,default_branch_source,default_branch_trigger,full_name,github_repo_id,id,installation_id,removed_at|repository=id;installation_repository_name=installation_id||'':''||lower(full_name)', 'verified_publication|github_repo_id,id,installation_id,removed_at|repository=id');

CREATE OR REPLACE TRIGGER "stored_value_mark_delete"
AFTER DELETE ON "github_installation_repositories" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('id', 'NULL', 'pull_request_and_changes|full_name,github_repo_id,id,installation_id|repository=id;pull_request_repository=id', 'repository_authority|default_branch_availability,default_branch_completeness,default_branch_credential_owner_id,default_branch_credential_type,default_branch_event_at,default_branch_mechanism,default_branch_name,default_branch_observation_key,default_branch_observed_at,default_branch_reason,default_branch_source,default_branch_trigger,full_name,github_repo_id,id,installation_id,removed_at|repository=id;installation_repository_name=installation_id||'':''||lower(full_name)', 'verified_publication|github_repo_id,id,installation_id,removed_at|repository=id');

CREATE OR REPLACE TRIGGER "stored_value_mark_truncate"
AFTER TRUNCATE ON "github_installation_repositories"
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('id', 'NULL', 'pull_request_and_changes|full_name,github_repo_id,id,installation_id|repository=id;pull_request_repository=id', 'repository_authority|default_branch_availability,default_branch_completeness,default_branch_credential_owner_id,default_branch_credential_type,default_branch_event_at,default_branch_mechanism,default_branch_name,default_branch_observation_key,default_branch_observed_at,default_branch_reason,default_branch_source,default_branch_trigger,full_name,github_repo_id,id,installation_id,removed_at|repository=id;installation_repository_name=installation_id||'':''||lower(full_name)', 'verified_publication|github_repo_id,id,installation_id,removed_at|repository=id');

COMMIT;
