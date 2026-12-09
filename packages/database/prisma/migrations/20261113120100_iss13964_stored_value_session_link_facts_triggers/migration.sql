-- ISS-13964 (PLN-2267 T-2.2): the triggers of the stored value
-- `session_link_facts`
-- (apps/api/app/branches/stored-values/branch-session-link-facts.ts), whose
-- columns the previous migration
-- (20261113120050_iss13964_stored_value_session_link_facts_columns) added;
-- nothing here takes a lock in a writer's transaction.
--
-- The triggers are rendered by
--   pnpm --filter api exec tsx __tests__/support/stored-values/render-trigger-ddl.ts
-- The value's backfill, its enqueue, is the next migration
-- (20261113120200_iss13964_stored_value_session_link_facts_v1), so it
-- runs after this transaction has released its locks; once the triggers are
-- committed every write marks, so the gap loses nothing.
--
-- ONE SHORT TRANSACTION, DDL only, touching no `branch_detail` lock: CREATE
-- TRIGGER takes SHARE ROW EXCLUSIVE on each input table, which blocks its
-- writers but not its readers; DROP TRIGGER IF EXISTS takes ACCESS EXCLUSIVE
-- only when the trigger exists, and none does before this file. All are held
-- to COMMIT; lock_timeout bounds each wait behind a long transaction, and a
-- timeout rolls the whole file back for the deploy's retry.
BEGIN;
SET LOCAL lock_timeout = '5s';

DROP TRIGGER IF EXISTS "stored_value_mark_insert" ON "artifact_links";
CREATE TRIGGER "stored_value_mark_insert"
AFTER INSERT ON "artifact_links" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('id', 'organization_id', 'session_link_facts|branch_participation,link_type,metadata,organization_id,source_id,target_id|branch=target_id');

DROP TRIGGER IF EXISTS "stored_value_mark_update" ON "artifact_links";
CREATE TRIGGER "stored_value_mark_update"
AFTER UPDATE ON "artifact_links" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('id', 'organization_id', 'session_link_facts|branch_participation,link_type,metadata,organization_id,source_id,target_id|branch=target_id');

DROP TRIGGER IF EXISTS "stored_value_mark_delete" ON "artifact_links";
CREATE TRIGGER "stored_value_mark_delete"
AFTER DELETE ON "artifact_links" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('id', 'organization_id', 'session_link_facts|branch_participation,link_type,metadata,organization_id,source_id,target_id|branch=target_id');

DROP TRIGGER IF EXISTS "stored_value_mark_truncate" ON "artifact_links";
CREATE TRIGGER "stored_value_mark_truncate"
AFTER TRUNCATE ON "artifact_links"
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('id', 'organization_id', 'session_link_facts|branch_participation,link_type,metadata,organization_id,source_id,target_id|branch=target_id');

DROP TRIGGER IF EXISTS "stored_value_mark_insert" ON "artifacts";
CREATE TRIGGER "stored_value_mark_insert"
AFTER INSERT ON "artifacts" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('id', 'organization_id', 'session_link_facts|id,organization_id,type|artifact=id');

DROP TRIGGER IF EXISTS "stored_value_mark_update" ON "artifacts";
CREATE TRIGGER "stored_value_mark_update"
AFTER UPDATE ON "artifacts" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('id', 'organization_id', 'session_link_facts|id,organization_id,type|artifact=id');

DROP TRIGGER IF EXISTS "stored_value_mark_delete" ON "artifacts";
CREATE TRIGGER "stored_value_mark_delete"
AFTER DELETE ON "artifacts" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('id', 'organization_id', 'session_link_facts|id,organization_id,type|artifact=id');

DROP TRIGGER IF EXISTS "stored_value_mark_truncate" ON "artifacts";
CREATE TRIGGER "stored_value_mark_truncate"
AFTER TRUNCATE ON "artifacts"
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('id', 'organization_id', 'session_link_facts|id,organization_id,type|artifact=id');

DROP TRIGGER IF EXISTS "stored_value_mark_insert" ON "session_detail";
CREATE TRIGGER "stored_value_mark_insert"
AFTER INSERT ON "session_detail" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('artifact_id', 'organization_id', 'session_link_facts|artifact_id,canonical_copy_id|artifact=artifact_id');

DROP TRIGGER IF EXISTS "stored_value_mark_update" ON "session_detail";
CREATE TRIGGER "stored_value_mark_update"
AFTER UPDATE ON "session_detail" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('artifact_id', 'organization_id', 'session_link_facts|artifact_id,canonical_copy_id|artifact=artifact_id');

DROP TRIGGER IF EXISTS "stored_value_mark_delete" ON "session_detail";
CREATE TRIGGER "stored_value_mark_delete"
AFTER DELETE ON "session_detail" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('artifact_id', 'organization_id', 'session_link_facts|artifact_id,canonical_copy_id|artifact=artifact_id');

DROP TRIGGER IF EXISTS "stored_value_mark_truncate" ON "session_detail";
CREATE TRIGGER "stored_value_mark_truncate"
AFTER TRUNCATE ON "session_detail"
FOR EACH STATEMENT EXECUTE FUNCTION "stored_value_mark"('artifact_id', 'organization_id', 'session_link_facts|artifact_id,canonical_copy_id|artifact=artifact_id');

COMMIT;
