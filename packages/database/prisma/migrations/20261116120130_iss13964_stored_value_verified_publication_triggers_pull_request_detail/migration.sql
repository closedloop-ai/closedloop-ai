-- ISS-13964 (PLN-2267 T-3.1): the `pull_request_detail` triggers of the stored value
-- `verified_publication`
-- (apps/api/app/branches/stored-values/verified-publication.ts), whose column
-- 20261116120000_iss13964_stored_value_verified_publication_column added.
--
-- The triggers are rendered by
--   pnpm --filter api exec tsx __tests__/support/stored-values/render-trigger-ddl.ts pull_request_detail
-- The value's other input tables get theirs in
--   20261116120100_iss13964_stored_value_verified_publication_triggers_branch_detail
--   20261116120110_iss13964_stored_value_verified_publication_triggers_github_installation_repositories
--   20261116120120_iss13964_stored_value_verified_publication_triggers_github_installations
-- and its backfill, an enqueue, is
-- 20261116120200_iss13964_stored_value_verified_publication_v1, which runs
-- after all four have committed: from then every write marks, and the enqueue
-- settles every Branch written before.
--
-- ONE SHORT TRANSACTION, DDL only, ONE TABLE: CREATE TRIGGER takes SHARE ROW
-- EXCLUSIVE on `pull_request_detail`, which blocks its writers but not its readers; DROP
-- TRIGGER IF EXISTS takes ACCESS EXCLUSIVE only when the trigger exists, and
-- none does before this file. One table per transaction, because a production
-- transaction writes two of these tables in turn
-- (apps/api/app/branches/pull-request-provider-identity.ts updates
-- `pull_request_detail`, then `branch_detail`): a migration holding one
-- table's lock while it waits on the other's can deadlock with that writer,
-- and Postgres then aborts one of the two. lock_timeout bounds the wait behind
-- a long transaction, and a timeout rolls the file back for the deploy's retry.
BEGIN;
SET LOCAL lock_timeout = '5s';

DROP TRIGGER IF EXISTS "stored_value_mark_insert" ON "pull_request_detail";
CREATE TRIGGER "stored_value_mark_insert"
AFTER INSERT ON "pull_request_detail" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('id', 'organization_id', 'verified_publication|branch_artifact_id,head_ref_name,head_ref_oid,head_repository_default_branch_availability,head_repository_default_branch_completeness,head_repository_default_branch_credential_type,head_repository_default_branch_mechanism,head_repository_default_branch_name,head_repository_default_branch_observation_key,head_repository_default_branch_observed_at,head_repository_default_branch_reason,head_repository_default_branch_source,head_repository_default_branch_trigger,head_repository_full_name,head_repository_github_id,organization_id|branch=branch_artifact_id');

DROP TRIGGER IF EXISTS "stored_value_mark_update" ON "pull_request_detail";
CREATE TRIGGER "stored_value_mark_update"
AFTER UPDATE ON "pull_request_detail" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('id', 'organization_id', 'verified_publication|branch_artifact_id,head_ref_name,head_ref_oid,head_repository_default_branch_availability,head_repository_default_branch_completeness,head_repository_default_branch_credential_type,head_repository_default_branch_mechanism,head_repository_default_branch_name,head_repository_default_branch_observation_key,head_repository_default_branch_observed_at,head_repository_default_branch_reason,head_repository_default_branch_source,head_repository_default_branch_trigger,head_repository_full_name,head_repository_github_id,organization_id|branch=branch_artifact_id');

DROP TRIGGER IF EXISTS "stored_value_mark_delete" ON "pull_request_detail";
CREATE TRIGGER "stored_value_mark_delete"
AFTER DELETE ON "pull_request_detail" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('id', 'organization_id', 'verified_publication|branch_artifact_id,head_ref_name,head_ref_oid,head_repository_default_branch_availability,head_repository_default_branch_completeness,head_repository_default_branch_credential_type,head_repository_default_branch_mechanism,head_repository_default_branch_name,head_repository_default_branch_observation_key,head_repository_default_branch_observed_at,head_repository_default_branch_reason,head_repository_default_branch_source,head_repository_default_branch_trigger,head_repository_full_name,head_repository_github_id,organization_id|branch=branch_artifact_id');

DROP TRIGGER IF EXISTS "stored_value_mark_truncate" ON "pull_request_detail";
CREATE TRIGGER "stored_value_mark_truncate"
AFTER TRUNCATE ON "pull_request_detail"
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('id', 'organization_id', 'verified_publication|branch_artifact_id,head_ref_name,head_ref_oid,head_repository_default_branch_availability,head_repository_default_branch_completeness,head_repository_default_branch_credential_type,head_repository_default_branch_mechanism,head_repository_default_branch_name,head_repository_default_branch_observation_key,head_repository_default_branch_observed_at,head_repository_default_branch_reason,head_repository_default_branch_source,head_repository_default_branch_trigger,head_repository_full_name,head_repository_github_id,organization_id|branch=branch_artifact_id');

COMMIT;
