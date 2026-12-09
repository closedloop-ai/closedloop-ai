-- ISS-13638: a stored per-branch list projection for `/branches`, kept never
-- stale by an invalidation queue the input tables' triggers write in the same
-- transaction as the change. Tables below are Prisma-generated; their indexes
-- build CONCURRENTLY in the three migrations after this one.
--
-- ONE EXPLICIT TRANSACTION. `prisma migrate deploy` applies a file without a
-- transaction wrapper (20260828140000_iss8462_pull_request_detail_desktop_originated),
-- so a failure among the 63 CREATE TRIGGER statements would otherwise commit a
-- partial trigger set: a table whose writes queue nothing while the reader
-- trusts its rows, and a retry that fails on the triggers already created.
--
-- LOCK IMPLICATION: CREATE TRIGGER takes SHARE ROW EXCLUSIVE on each of the 21
-- input tables, and this transaction holds them to COMMIT, so writes to those
-- tables wait for the rest of the file (catalog writes plus one INSERT of one
-- row per Branch). The risk is queueing behind a long transaction already
-- holding one of them; lock_timeout bounds it with the 5 s this repo's hot-table
-- migrations use (20260827120000_iss8070, 20260902100000_iss7149), and a
-- timeout rolls the whole file back for the deploy's recovery to retry.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- CreateTable
CREATE TABLE "branch_list_projections" (
    "artifact_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "listable" BOOLEAN NOT NULL,
    "derivation_version" TEXT NOT NULL,
    "activity_at" TIMESTAMP(3),
    "repository_sort_key" TEXT,
    "branch_sort_key" TEXT,
    "branch_name" TEXT,
    "repository" TEXT,
    "status" TEXT,
    "priority" "Priority",
    "pull_request_number" INTEGER,
    "pull_request_presence" TEXT,
    "loc_change" INTEGER,
    "session_count" INTEGER,
    "tag_ids" TEXT[],
    "tag_names" TEXT[],
    "owner_key" TEXT,
    "owner_label" TEXT,
    "owner_availability" TEXT,
    "collaborator_keys" TEXT[],
    "collaborator_labels" TEXT[],
    "collaborator_availability" TEXT,
    "computed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "branch_list_projections_pkey" PRIMARY KEY ("artifact_id")
);

-- CreateTable
CREATE TABLE "branch_list_projection_invalidations" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_artifact_id" UUID NOT NULL,
    "backfill" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "branch_list_projection_invalidations_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "branch_list_projections" ADD CONSTRAINT "branch_list_projections_artifact_fkey" FOREIGN KEY ("artifact_id") REFERENCES "artifacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ISS-13638 branch list projection triggers begin
--
-- HAND-WRITTEN: Prisma cannot express a trigger or a function.
--
-- A stored `branch_list_projections` row is read only while no invalidation
-- is pending for its Branch. Every table the stored derivation reads
-- (`apps/api/app/branches/branch-list-sql/branch-list-projection-sql.ts`)
-- carries the three statement triggers below, so the invalidation commits or
-- rolls back with the write that changed an input, whichever code path wrote
-- it. `branch-list-projection-triggers.integration.test.ts` holds the trigger
-- set to the relations and columns that derivation's plan reads.
--
-- Arguments, all text:
--   0: the comma-separated primary-key columns pairing an UPDATE's old and new
--      rows;
--   1: the comma-separated columns whose change invalidates: every column the
--      stored derivation reads from the table;
--   2..: `kind:column` mappings from a changed row to the Branches it feeds:
--      branch       the column holds a Branch artifact id;
--      artifact     an artifact id: the Branch itself, or a Session and every
--                   Branch it links to;
--      thread       a comment thread id: its artifact (as `artifact`), and
--                   the Branch whose GitHub thread projection names it;
--      github_thread  only the latter;
--      pull_request a pull_request_detail id: its Branch;
--      tag          a tag id: every Branch carrying it;
--      installation a GitHub installation id: every Branch of its organization;
--      organization an organization id: every Branch of it.
--
-- The trigger only appends rows to a table with no unique key and no foreign
-- key, so a concurrent write can neither block it nor deadlock with it.
CREATE FUNCTION "branch_list_projection_invalidate"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  pair_columns text[] := string_to_array(TG_ARGV[0], ',');
  read_columns text[] := string_to_array(TG_ARGV[1], ',');
  mapping text;
  kind text;
  key_column text;
  keys uuid[];
  branch_ids uuid[];
  pair_predicate text;
  unpaired_predicate text;
  changed_predicate text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    SELECT
      string_agg(format('n.%1$I = o.%1$I', pair_column), ' AND '),
      string_agg(format('o.%1$I IS NULL OR n.%1$I IS NULL', pair_column), ' OR ')
    INTO pair_predicate, unpaired_predicate
    FROM unnest(pair_columns) AS pair_column;
    SELECT
      format('ROW(%s) IS DISTINCT FROM ROW(%s)',
        string_agg(format('o.%I', read_column), ', '),
        string_agg(format('n.%I', read_column), ', '))
    INTO changed_predicate
    FROM unnest(read_columns) AS read_column;
  END IF;

  FOR i IN 2 .. TG_NARGS - 1 LOOP
    mapping := TG_ARGV[i];
    kind := split_part(mapping, ':', 1);
    key_column := split_part(mapping, ':', 2);

    IF TG_OP = 'INSERT' THEN
      EXECUTE format(
        'SELECT array_agg(DISTINCT %1$I) FROM new_rows WHERE %1$I IS NOT NULL',
        key_column
      ) INTO keys;
    ELSIF TG_OP = 'DELETE' THEN
      EXECUTE format(
        'SELECT array_agg(DISTINCT %1$I) FROM old_rows WHERE %1$I IS NOT NULL',
        key_column
      ) INTO keys;
    ELSE
      -- A row whose key moved (no partner on the other side) counts as changed.
      EXECUTE format(
        'SELECT array_agg(DISTINCT changed.key)
         FROM old_rows o
         FULL JOIN new_rows n ON %2$s
         CROSS JOIN LATERAL (VALUES (o.%1$I), (n.%1$I)) changed(key)
         WHERE changed.key IS NOT NULL
           AND (%3$s OR %4$s)',
        key_column, pair_predicate, unpaired_predicate, changed_predicate
      ) INTO keys;
    END IF;

    CONTINUE WHEN keys IS NULL;

    IF kind = 'branch' THEN
      branch_ids := keys;
    ELSIF kind = 'artifact' THEN
      branch_ids := keys || ARRAY(
        SELECT link."target_id" FROM "artifact_links" link
        WHERE link."source_id" = ANY (keys)
      );
    ELSIF kind = 'thread' OR kind = 'github_thread' THEN
      branch_ids := ARRAY(
        SELECT projection."branch_artifact_id"
        FROM "github_comment_thread_projections" projection
        WHERE projection."thread_id" = ANY (keys)
      );
      IF kind = 'thread' THEN
        branch_ids := branch_ids || ARRAY(
          SELECT thread."artifact_id" FROM "comment_threads" thread
          WHERE thread."id" = ANY (keys)
        ) || ARRAY(
          SELECT link."target_id"
          FROM "comment_threads" thread
          INNER JOIN "artifact_links" link ON link."source_id" = thread."artifact_id"
          WHERE thread."id" = ANY (keys)
        );
      END IF;
    ELSIF kind = 'pull_request' THEN
      branch_ids := ARRAY(
        SELECT pull_request."branch_artifact_id" FROM "pull_request_detail" pull_request
        WHERE pull_request."id" = ANY (keys)
      );
    ELSIF kind = 'tag' THEN
      branch_ids := ARRAY(
        SELECT tagged."artifact_id" FROM "tag_artifacts" tagged
        WHERE tagged."tag_id" = ANY (keys)
      );
    ELSIF kind = 'installation' THEN
      branch_ids := ARRAY(
        SELECT branch."id" FROM "artifacts" branch
        WHERE branch."type" = 'BRANCH'
          AND branch."organization_id" IN (
            SELECT installation."organization_id" FROM "github_installations" installation
            WHERE installation."id" = ANY (keys)
          )
      );
    ELSIF kind = 'organization' THEN
      branch_ids := ARRAY(
        SELECT branch."id" FROM "artifacts" branch
        WHERE branch."type" = 'BRANCH' AND branch."organization_id" = ANY (keys)
      );
    ELSE
      RAISE EXCEPTION 'branch_list_projection_invalidate: unknown mapping kind %', kind;
    END IF;

    -- Queued under the Branch's organization, and under the organization a
    -- row is stored for when they differ, so a row whose artifact moved
    -- organization or stopped being a Branch is no longer read there either.
    INSERT INTO "branch_list_projection_invalidations" ("organization_id", "branch_artifact_id")
    SELECT branch."organization_id", branch."id"
    FROM "artifacts" branch
    WHERE branch."id" = ANY (branch_ids) AND branch."type" = 'BRANCH'
    UNION
    SELECT stored."organization_id", stored."artifact_id"
    FROM "branch_list_projections" stored
    WHERE stored."artifact_id" = ANY (branch_ids);
  END LOOP;
  RETURN NULL;
END $$;

CREATE TRIGGER "branch_list_projection_invalidate_insert"
AFTER INSERT ON "artifacts" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'assignee_id,created_by_id,id,organization_id,priority,status,type', 'artifact:id');
CREATE TRIGGER "branch_list_projection_invalidate_update"
AFTER UPDATE ON "artifacts" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'assignee_id,created_by_id,id,organization_id,priority,status,type', 'artifact:id');
CREATE TRIGGER "branch_list_projection_invalidate_delete"
AFTER DELETE ON "artifacts" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'assignee_id,created_by_id,id,organization_id,priority,status,type', 'artifact:id');

CREATE TRIGGER "branch_list_projection_invalidate_insert"
AFTER INSERT ON "branch_detail" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('artifact_id', 'artifact_id,branch_name,file_cache_capped,file_cache_head_sha,first_pushed_at,head_sha,push_coverage_availability,push_source,repository_full_name,repository_id', 'branch:artifact_id');
CREATE TRIGGER "branch_list_projection_invalidate_update"
AFTER UPDATE ON "branch_detail" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('artifact_id', 'artifact_id,branch_name,file_cache_capped,file_cache_head_sha,first_pushed_at,head_sha,push_coverage_availability,push_source,repository_full_name,repository_id', 'branch:artifact_id');
CREATE TRIGGER "branch_list_projection_invalidate_delete"
AFTER DELETE ON "branch_detail" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('artifact_id', 'artifact_id,branch_name,file_cache_capped,file_cache_head_sha,first_pushed_at,head_sha,push_coverage_availability,push_source,repository_full_name,repository_id', 'branch:artifact_id');

CREATE TRIGGER "branch_list_projection_invalidate_insert"
AFTER INSERT ON "branch_activity_atoms" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'attribution_kind,branch_artifact_id,compatibility_alias_for_source_event_id,completeness,created_at,occurred_at,organization_id,pull_request_detail_id,source,source_event_id,version', 'branch:branch_artifact_id');
CREATE TRIGGER "branch_list_projection_invalidate_update"
AFTER UPDATE ON "branch_activity_atoms" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'attribution_kind,branch_artifact_id,compatibility_alias_for_source_event_id,completeness,created_at,occurred_at,organization_id,pull_request_detail_id,source,source_event_id,version', 'branch:branch_artifact_id');
CREATE TRIGGER "branch_list_projection_invalidate_delete"
AFTER DELETE ON "branch_activity_atoms" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'attribution_kind,branch_artifact_id,compatibility_alias_for_source_event_id,completeness,created_at,occurred_at,organization_id,pull_request_detail_id,source,source_event_id,version', 'branch:branch_artifact_id');

CREATE TRIGGER "branch_list_projection_invalidate_insert"
AFTER INSERT ON "pull_request_detail" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'additions,author_actor_type,author_login,author_provider_user_id,branch_artifact_id,changed_files,closed_at,deletions,github_created_at,head_ref_name,head_ref_oid,head_repository_default_branch_availability,head_repository_default_branch_completeness,head_repository_default_branch_credential_type,head_repository_default_branch_mechanism,head_repository_default_branch_name,head_repository_default_branch_observation_key,head_repository_default_branch_observed_at,head_repository_default_branch_reason,head_repository_default_branch_source,head_repository_default_branch_trigger,head_repository_full_name,head_repository_github_id,html_url,id,is_draft,last_verified_at,merged_at,number,organization_id,pr_state,repository_full_name,repository_id,review_decision,title', 'branch:branch_artifact_id');
CREATE TRIGGER "branch_list_projection_invalidate_update"
AFTER UPDATE ON "pull_request_detail" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'additions,author_actor_type,author_login,author_provider_user_id,branch_artifact_id,changed_files,closed_at,deletions,github_created_at,head_ref_name,head_ref_oid,head_repository_default_branch_availability,head_repository_default_branch_completeness,head_repository_default_branch_credential_type,head_repository_default_branch_mechanism,head_repository_default_branch_name,head_repository_default_branch_observation_key,head_repository_default_branch_observed_at,head_repository_default_branch_reason,head_repository_default_branch_source,head_repository_default_branch_trigger,head_repository_full_name,head_repository_github_id,html_url,id,is_draft,last_verified_at,merged_at,number,organization_id,pr_state,repository_full_name,repository_id,review_decision,title', 'branch:branch_artifact_id');
CREATE TRIGGER "branch_list_projection_invalidate_delete"
AFTER DELETE ON "pull_request_detail" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'additions,author_actor_type,author_login,author_provider_user_id,branch_artifact_id,changed_files,closed_at,deletions,github_created_at,head_ref_name,head_ref_oid,head_repository_default_branch_availability,head_repository_default_branch_completeness,head_repository_default_branch_credential_type,head_repository_default_branch_mechanism,head_repository_default_branch_name,head_repository_default_branch_observation_key,head_repository_default_branch_observed_at,head_repository_default_branch_reason,head_repository_default_branch_source,head_repository_default_branch_trigger,head_repository_full_name,head_repository_github_id,html_url,id,is_draft,last_verified_at,merged_at,number,organization_id,pr_state,repository_full_name,repository_id,review_decision,title', 'branch:branch_artifact_id');

CREATE TRIGGER "branch_list_projection_invalidate_insert"
AFTER INSERT ON "artifact_links" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'branch_participation,branch_participation_method,branch_participation_observed_at,link_type,metadata,organization_id,source_id,target_id', 'branch:target_id');
CREATE TRIGGER "branch_list_projection_invalidate_update"
AFTER UPDATE ON "artifact_links" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'branch_participation,branch_participation_method,branch_participation_observed_at,link_type,metadata,organization_id,source_id,target_id', 'branch:target_id');
CREATE TRIGGER "branch_list_projection_invalidate_delete"
AFTER DELETE ON "artifact_links" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'branch_participation,branch_participation_method,branch_participation_observed_at,link_type,metadata,organization_id,source_id,target_id', 'branch:target_id');

CREATE TRIGGER "branch_list_projection_invalidate_insert"
AFTER INSERT ON "session_detail" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('artifact_id', 'artifact_id,canonical_copy_id,last_activity_at', 'artifact:artifact_id');
CREATE TRIGGER "branch_list_projection_invalidate_update"
AFTER UPDATE ON "session_detail" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('artifact_id', 'artifact_id,canonical_copy_id,last_activity_at', 'artifact:artifact_id');
CREATE TRIGGER "branch_list_projection_invalidate_delete"
AFTER DELETE ON "session_detail" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('artifact_id', 'artifact_id,canonical_copy_id,last_activity_at', 'artifact:artifact_id');

CREATE TRIGGER "branch_list_projection_invalidate_insert"
AFTER INSERT ON "comment_threads" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'artifact_id,id,organization_id,source', 'artifact:artifact_id', 'github_thread:id');
CREATE TRIGGER "branch_list_projection_invalidate_update"
AFTER UPDATE ON "comment_threads" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'artifact_id,id,organization_id,source', 'artifact:artifact_id', 'github_thread:id');
CREATE TRIGGER "branch_list_projection_invalidate_delete"
AFTER DELETE ON "comment_threads" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'artifact_id,id,organization_id,source', 'artifact:artifact_id', 'github_thread:id');

CREATE TRIGGER "branch_list_projection_invalidate_insert"
AFTER INSERT ON "comments" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'author_id,created_at,deleted_at,id,thread_id', 'thread:thread_id');
CREATE TRIGGER "branch_list_projection_invalidate_update"
AFTER UPDATE ON "comments" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'author_id,created_at,deleted_at,id,thread_id', 'thread:thread_id');
CREATE TRIGGER "branch_list_projection_invalidate_delete"
AFTER DELETE ON "comments" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'author_id,created_at,deleted_at,id,thread_id', 'thread:thread_id');

CREATE TRIGGER "branch_list_projection_invalidate_insert"
AFTER INSERT ON "github_comment_thread_projections" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('thread_id', 'branch_artifact_id,deleted_at,pull_request_detail_id,thread_id', 'branch:branch_artifact_id');
CREATE TRIGGER "branch_list_projection_invalidate_update"
AFTER UPDATE ON "github_comment_thread_projections" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('thread_id', 'branch_artifact_id,deleted_at,pull_request_detail_id,thread_id', 'branch:branch_artifact_id');
CREATE TRIGGER "branch_list_projection_invalidate_delete"
AFTER DELETE ON "github_comment_thread_projections" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('thread_id', 'branch_artifact_id,deleted_at,pull_request_detail_id,thread_id', 'branch:branch_artifact_id');

CREATE TRIGGER "branch_list_projection_invalidate_insert"
AFTER INSERT ON "github_comment_projections" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('comment_id', 'comment_id,external_author_id,github_deleted_at,thread_id', 'github_thread:thread_id');
CREATE TRIGGER "branch_list_projection_invalidate_update"
AFTER UPDATE ON "github_comment_projections" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('comment_id', 'comment_id,external_author_id,github_deleted_at,thread_id', 'github_thread:thread_id');
CREATE TRIGGER "branch_list_projection_invalidate_delete"
AFTER DELETE ON "github_comment_projections" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('comment_id', 'comment_id,external_author_id,github_deleted_at,thread_id', 'github_thread:thread_id');

CREATE TRIGGER "branch_list_projection_invalidate_insert"
AFTER INSERT ON "pull_request_comment_acquisitions" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('pull_request_detail_id,lane', 'lane,organization_id,pull_request_detail_id,status', 'pull_request:pull_request_detail_id');
CREATE TRIGGER "branch_list_projection_invalidate_update"
AFTER UPDATE ON "pull_request_comment_acquisitions" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('pull_request_detail_id,lane', 'lane,organization_id,pull_request_detail_id,status', 'pull_request:pull_request_detail_id');
CREATE TRIGGER "branch_list_projection_invalidate_delete"
AFTER DELETE ON "pull_request_comment_acquisitions" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('pull_request_detail_id,lane', 'lane,organization_id,pull_request_detail_id,status', 'pull_request:pull_request_detail_id');

CREATE TRIGGER "branch_list_projection_invalidate_insert"
AFTER INSERT ON "branch_push_contributions" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'actor_type,after_sha,before_sha,branch_artifact_id,id,observed_at,organization_id,provider_user_id,ref_name,repository_full_name', 'branch:branch_artifact_id');
CREATE TRIGGER "branch_list_projection_invalidate_update"
AFTER UPDATE ON "branch_push_contributions" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'actor_type,after_sha,before_sha,branch_artifact_id,id,observed_at,organization_id,provider_user_id,ref_name,repository_full_name', 'branch:branch_artifact_id');
CREATE TRIGGER "branch_list_projection_invalidate_delete"
AFTER DELETE ON "branch_push_contributions" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'actor_type,after_sha,before_sha,branch_artifact_id,id,observed_at,organization_id,provider_user_id,ref_name,repository_full_name', 'branch:branch_artifact_id');

CREATE TRIGGER "branch_list_projection_invalidate_insert"
AFTER INSERT ON "artifact_activity_events" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'actor_id,actor_type,artifact_id,organization_id', 'branch:artifact_id');
CREATE TRIGGER "branch_list_projection_invalidate_update"
AFTER UPDATE ON "artifact_activity_events" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'actor_id,actor_type,artifact_id,organization_id', 'branch:artifact_id');
CREATE TRIGGER "branch_list_projection_invalidate_delete"
AFTER DELETE ON "artifact_activity_events" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'actor_id,actor_type,artifact_id,organization_id', 'branch:artifact_id');

CREATE TRIGGER "branch_list_projection_invalidate_insert"
AFTER INSERT ON "branch_file_changes" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'additions,branch_artifact_id,deletions,head_sha', 'branch:branch_artifact_id');
CREATE TRIGGER "branch_list_projection_invalidate_update"
AFTER UPDATE ON "branch_file_changes" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'additions,branch_artifact_id,deletions,head_sha', 'branch:branch_artifact_id');
CREATE TRIGGER "branch_list_projection_invalidate_delete"
AFTER DELETE ON "branch_file_changes" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'additions,branch_artifact_id,deletions,head_sha', 'branch:branch_artifact_id');

CREATE TRIGGER "branch_list_projection_invalidate_insert"
AFTER INSERT ON "tag_artifacts" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'artifact_id,tag_id', 'branch:artifact_id');
CREATE TRIGGER "branch_list_projection_invalidate_update"
AFTER UPDATE ON "tag_artifacts" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'artifact_id,tag_id', 'branch:artifact_id');
CREATE TRIGGER "branch_list_projection_invalidate_delete"
AFTER DELETE ON "tag_artifacts" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'artifact_id,tag_id', 'branch:artifact_id');

CREATE TRIGGER "branch_list_projection_invalidate_insert"
AFTER INSERT ON "tags" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'id,name,organization_id', 'tag:id');
CREATE TRIGGER "branch_list_projection_invalidate_update"
AFTER UPDATE ON "tags" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'id,name,organization_id', 'tag:id');
CREATE TRIGGER "branch_list_projection_invalidate_delete"
AFTER DELETE ON "tags" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'id,name,organization_id', 'tag:id');

CREATE TRIGGER "branch_list_projection_invalidate_insert"
AFTER INSERT ON "users" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'active,clerk_id,email,first_name,id,last_name,organization_id', 'organization:organization_id');
CREATE TRIGGER "branch_list_projection_invalidate_update"
AFTER UPDATE ON "users" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'active,clerk_id,email,first_name,id,last_name,organization_id', 'organization:organization_id');
CREATE TRIGGER "branch_list_projection_invalidate_delete"
AFTER DELETE ON "users" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'active,clerk_id,email,first_name,id,last_name,organization_id', 'organization:organization_id');

CREATE TRIGGER "branch_list_projection_invalidate_insert"
AFTER INSERT ON "github_user_connections" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'github_node_id,github_user_id,login,organization_id,revoked_at,user_id', 'organization:organization_id');
CREATE TRIGGER "branch_list_projection_invalidate_update"
AFTER UPDATE ON "github_user_connections" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'github_node_id,github_user_id,login,organization_id,revoked_at,user_id', 'organization:organization_id');
CREATE TRIGGER "branch_list_projection_invalidate_delete"
AFTER DELETE ON "github_user_connections" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'github_node_id,github_user_id,login,organization_id,revoked_at,user_id', 'organization:organization_id');

CREATE TRIGGER "branch_list_projection_invalidate_insert"
AFTER INSERT ON "external_comment_authors" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'display_name,id,organization_id,provider,provider_detail,provider_login,provider_user_id,user_id', 'organization:organization_id');
CREATE TRIGGER "branch_list_projection_invalidate_update"
AFTER UPDATE ON "external_comment_authors" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'display_name,id,organization_id,provider,provider_detail,provider_login,provider_user_id,user_id', 'organization:organization_id');
CREATE TRIGGER "branch_list_projection_invalidate_delete"
AFTER DELETE ON "external_comment_authors" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'display_name,id,organization_id,provider,provider_detail,provider_login,provider_user_id,user_id', 'organization:organization_id');

CREATE TRIGGER "branch_list_projection_invalidate_insert"
AFTER INSERT ON "github_installations" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'id,organization_id,status', 'organization:organization_id');
CREATE TRIGGER "branch_list_projection_invalidate_update"
AFTER UPDATE ON "github_installations" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'id,organization_id,status', 'organization:organization_id');
CREATE TRIGGER "branch_list_projection_invalidate_delete"
AFTER DELETE ON "github_installations" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'id,organization_id,status', 'organization:organization_id');

CREATE TRIGGER "branch_list_projection_invalidate_insert"
AFTER INSERT ON "github_installation_repositories" REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'full_name,github_repo_id,id,installation_id,removed_at', 'installation:installation_id');
CREATE TRIGGER "branch_list_projection_invalidate_update"
AFTER UPDATE ON "github_installation_repositories" REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'full_name,github_repo_id,id,installation_id,removed_at', 'installation:installation_id');
CREATE TRIGGER "branch_list_projection_invalidate_delete"
AFTER DELETE ON "github_installation_repositories" REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION "branch_list_projection_invalidate"('id', 'full_name,github_repo_id,id,installation_id,removed_at', 'installation:installation_id');

-- Queue every existing Branch, so a Branch with no stored row always has a
-- pending invalidation; `/cron/refresh-branch-list-projections` drains it in
-- batches, and `/branches` reads the live statement for an organization until
-- its `backfill` rows are gone. One row per Branch artifact, no derivation.
INSERT INTO "branch_list_projection_invalidations" ("organization_id", "branch_artifact_id", "backfill")
SELECT "organization_id", "id", true
FROM "artifacts"
WHERE "type" = 'BRANCH';
-- ISS-13638 branch list projection triggers end

COMMIT;
