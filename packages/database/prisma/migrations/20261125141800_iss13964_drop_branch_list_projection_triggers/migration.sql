-- ISS-13964 (PLN-2267 T-9.1, AC-014): drop ISS-13638's 63
-- `branch_list_projection_invalidate_*` triggers and their function, created
-- by 20261105052200_iss13638_branch_list_projections. Nothing reads
-- `branch_list_projections` since P8 (#10144) deleted the read arm, so without
-- the triggers `/cron/refresh-branch-list-projections` drains a queue nothing
-- refills until P9b deletes it; both tables stay until P10. The
-- `stored_value_mark` triggers and function are other objects and stay.
--
-- The DROP TRIGGER statements are rendered from 20261105052200, one per
-- CREATE TRIGGER there, in its order;
-- __tests__/iss13964-drop-branch-list-projection-triggers-migration.test.ts
-- holds the two files to the same 63 (name, table) pairs.
--
-- ONE TABLE PER TRANSACTION. DROP TRIGGER takes ACCESS EXCLUSIVE on its table,
-- which blocks readers as well as writers, and holds it to COMMIT. Holding one
-- table's lock while waiting on another's can deadlock with a production
-- transaction that writes two of these tables in turn (the reason
-- 20261117160140_iss13964_stored_value_pull_request_and_changes_triggers_github_installations
-- gives: `file-cache-service.ts` writes `branch_file_changes`, then
-- `branch_detail`). lock_timeout bounds each wait behind a long transaction. A
-- timeout fails the file with the earlier tables' drops committed: every
-- statement is IF EXISTS, so the deploy's rolled-back retry runs it to the end,
-- and a partial drop meanwhile only means fewer rows for a queue nothing reads.
--
-- The function goes last, without CASCADE, so a trigger this file missed
-- fails the deploy instead of being dropped unnamed.
--
-- ROLLBACK: a forward migration re-creating the function and the 63 triggers
-- from 20261105052200.

BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_insert" ON "artifacts";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_update" ON "artifacts";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_delete" ON "artifacts";
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_insert" ON "branch_detail";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_update" ON "branch_detail";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_delete" ON "branch_detail";
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_insert" ON "branch_activity_atoms";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_update" ON "branch_activity_atoms";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_delete" ON "branch_activity_atoms";
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_insert" ON "pull_request_detail";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_update" ON "pull_request_detail";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_delete" ON "pull_request_detail";
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_insert" ON "artifact_links";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_update" ON "artifact_links";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_delete" ON "artifact_links";
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_insert" ON "session_detail";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_update" ON "session_detail";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_delete" ON "session_detail";
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_insert" ON "comment_threads";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_update" ON "comment_threads";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_delete" ON "comment_threads";
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_insert" ON "comments";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_update" ON "comments";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_delete" ON "comments";
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_insert" ON "github_comment_thread_projections";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_update" ON "github_comment_thread_projections";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_delete" ON "github_comment_thread_projections";
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_insert" ON "github_comment_projections";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_update" ON "github_comment_projections";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_delete" ON "github_comment_projections";
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_insert" ON "pull_request_comment_acquisitions";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_update" ON "pull_request_comment_acquisitions";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_delete" ON "pull_request_comment_acquisitions";
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_insert" ON "branch_push_contributions";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_update" ON "branch_push_contributions";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_delete" ON "branch_push_contributions";
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_insert" ON "artifact_activity_events";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_update" ON "artifact_activity_events";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_delete" ON "artifact_activity_events";
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_insert" ON "branch_file_changes";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_update" ON "branch_file_changes";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_delete" ON "branch_file_changes";
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_insert" ON "tag_artifacts";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_update" ON "tag_artifacts";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_delete" ON "tag_artifacts";
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_insert" ON "tags";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_update" ON "tags";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_delete" ON "tags";
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_insert" ON "users";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_update" ON "users";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_delete" ON "users";
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_insert" ON "github_user_connections";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_update" ON "github_user_connections";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_delete" ON "github_user_connections";
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_insert" ON "external_comment_authors";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_update" ON "external_comment_authors";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_delete" ON "external_comment_authors";
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_insert" ON "github_installations";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_update" ON "github_installations";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_delete" ON "github_installations";
COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_insert" ON "github_installation_repositories";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_update" ON "github_installation_repositories";
DROP TRIGGER IF EXISTS "branch_list_projection_invalidate_delete" ON "github_installation_repositories";
COMMIT;

DROP FUNCTION IF EXISTS "branch_list_projection_invalidate"();
