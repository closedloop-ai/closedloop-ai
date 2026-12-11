-- The cursor reads small, indexed revision rows in the same MVCC snapshot as
-- the page. Trigger logic cannot be expressed in the Prisma schema.
-- ONE EXPLICIT TRANSACTION, as 20261105052200_iss13638_branch_list_projections
-- does: `prisma migrate deploy` applies a file without a transaction wrapper, so
-- a failure among the CREATE TRIGGER statements below would otherwise commit a
-- partial trigger set. Until COMMIT the file holds SHARE ROW EXCLUSIVE on each
-- table it adds a trigger to (artifacts, comments, comment_threads,
-- artifact_links, document_detail, branch_detail, pull_request_detail, users,
-- custom_fields, custom_field_enum_options, custom_field_values,
-- github_installations, github_installation_repositories) and on organizations,
-- the table the revision rows' foreign key references. It writes only catalog
-- rows and two new empty tables, and lock_timeout bounds each wait with the 5 s
-- this repo's hot-table migrations use (20260827120000_iss8070,
-- 20260902100000_iss7149).
--
-- APPEND-ONLY MARKS, as stored_value_marks (20261113120000_iss13964): a
-- trigger only appends a row to project_tree_sort_marks, so a write never
-- blocks or fails on a shared row. A scope's revision is its folded count plus
-- its pending marks, read in one statement; any committed mark changes it. The
-- hourly /cron/cleanup-artifact-link-tree-pages run folds marks into
-- project_tree_sort_revisions.folded_marks and prunes rows whose scope is gone.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE "project_tree_sort_revisions" (
  "organization_id" UUID NOT NULL,
  "scope_id" UUID NOT NULL,
  "source" TEXT NOT NULL,
  "folded_marks" BIGINT NOT NULL DEFAULT 0,
  CONSTRAINT "project_tree_sort_revisions_pkey" PRIMARY KEY ("organization_id", "scope_id", "source"),
  CONSTRAINT "project_tree_sort_revisions_organization_id_fkey" FOREIGN KEY ("organization_id")
    REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "project_tree_sort_marks" (
  "id" BIGSERIAL NOT NULL,
  "organization_id" UUID NOT NULL,
  "scope_id" UUID NOT NULL,
  "source" TEXT NOT NULL,
  "marked_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "project_tree_sort_marks_pkey" PRIMARY KEY ("id")
);

-- index-lock-ok(project_tree_sort_marks): table is created empty in this same migration so the build locks zero rows with no concurrent writer, and CONCURRENTLY cannot run inside the explicit transaction that makes table creation and trigger installation atomic
CREATE INDEX IF NOT EXISTS "project_tree_sort_marks_organization_id_scope_id_source_idx"
  ON "project_tree_sort_marks"("organization_id", "scope_id", "source");

CREATE FUNCTION project_tree_mark_sort(org UUID, scope UUID, sort_source TEXT)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO project_tree_sort_marks (organization_id, scope_id, source)
  SELECT org, scope, sort_source
  WHERE scope IS NOT NULL AND EXISTS (SELECT 1 FROM organizations WHERE id = org);
$$;

CREATE FUNCTION project_tree_mark_artifact_sorts(ids UUID[], sort_source TEXT)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO project_tree_sort_marks (organization_id, scope_id, source)
  SELECT DISTINCT a.organization_id, a.project_id, sort_source
  FROM artifacts a
  JOIN organizations o ON o.id = a.organization_id
  WHERE a.id = ANY(ids) AND a.project_id IS NOT NULL;
$$;

CREATE FUNCTION project_tree_sort_artifact_changed()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Bulk writes can change thousands of rows with the same project and sort
  -- source. Replan the constant statement for the current transition-table
  -- sizes, then append one mark per scope and source.
  EXECUTE $revision$
  WITH changed AS (
    SELECT n.id, n.organization_id, n.project_id,
      o.subtype IS DISTINCT FROM n.subtype AS subtype_changed,
      ROW(o.subtype, o.sort_order) IS DISTINCT FROM ROW(n.subtype, n.sort_order) AS typed_changed,
      o.name IS DISTINCT FROM n.name AS title_changed,
      o.assignee_id IS DISTINCT FROM n.assignee_id AS assignee_changed,
      o.status IS DISTINCT FROM n.status AS status_changed,
      o.priority IS DISTINCT FROM n.priority AS priority_changed,
      o.updated_at IS DISTINCT FROM n.updated_at AS updated_changed,
      ROW(o.name, o.project_id) IS DISTINCT FROM ROW(n.name, n.project_id) AS parent_changed
    FROM new_artifacts n JOIN old_artifacts o ON o.id = n.id
  ), marks AS (
    SELECT c.organization_id, c.project_id, mark.source
    FROM changed c CROSS JOIN LATERAL (VALUES
      ('artifact', c.subtype_changed),
      ('typed-membership', c.typed_changed),
      ('title', c.title_changed),
      ('assignee', c.assignee_changed),
      ('status', c.status_changed),
      ('priority', c.priority_changed),
      ('updated', c.updated_changed)
    ) AS mark(source, applies)
    WHERE mark.applies AND c.project_id IS NOT NULL
    UNION ALL
    SELECT target.organization_id, target.project_id, 'parent'
    FROM changed c
    JOIN artifact_links link ON link.source_id = c.id
      AND link.organization_id = c.organization_id AND link.link_type = 'PRODUCES'
    JOIN artifacts target ON target.id = link.target_id AND target.organization_id = c.organization_id
    WHERE c.parent_changed AND target.project_id IS NOT NULL
  )
  INSERT INTO project_tree_sort_marks (organization_id, scope_id, source)
  SELECT DISTINCT m.organization_id, m.project_id, m.source
  FROM marks m JOIN organizations o ON o.id = m.organization_id
  $revision$;
  RETURN NULL;
END;
$$;

CREATE TRIGGER artifacts_project_tree_sort_revision
AFTER UPDATE ON artifacts REFERENCING OLD TABLE AS old_artifacts NEW TABLE AS new_artifacts
FOR EACH STATEMENT EXECUTE FUNCTION project_tree_sort_artifact_changed();

-- A Comments key counts threads that have at least one live comment.
-- Compare membership across the entire statement so a bulk first insert
-- invalidates the cursor even if its new comments can already see one another.
-- Every step is one set-based statement over the per-thread summary: a
-- per-thread loop matching each thread against arrays of the statement's ids
-- is quadratic, and a 100k-row comment insert never finished inside its hook.
CREATE FUNCTION project_tree_sort_comment_membership_changed()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  -- Per touched thread: live comments this statement added, and whether it
  -- removed one.
  thread_ids UUID[];
  added_counts INT[];
  removed_flags BOOLEAN[];
  affected_artifacts UUID[];
BEGIN
  -- A delete cascading from a deleted thread finds no counted thread left; the
  -- thread delete marks the revision itself. Checked before any lock or count,
  -- and nested: an INSERT has no old_comments for the condition to plan against.
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (
      SELECT 1 FROM comment_threads t
      WHERE t.id IN (SELECT thread_id FROM old_comments WHERE deleted_at IS NULL)
        AND t.source IN ('NATIVE', 'LIVEBLOCKS')
    ) THEN
      RETURN NULL;
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT array_agg(thread_id ORDER BY thread_id), array_agg(added ORDER BY thread_id),
           array_agg(false ORDER BY thread_id)
    FROM (
      SELECT thread_id, count(*)::INT AS added FROM new_comments
      WHERE deleted_at IS NULL GROUP BY thread_id
    ) summary
    INTO thread_ids, added_counts, removed_flags;
  ELSIF TG_OP = 'DELETE' THEN
    SELECT array_agg(thread_id ORDER BY thread_id), array_agg(0 ORDER BY thread_id),
           array_agg(true ORDER BY thread_id)
    FROM (SELECT DISTINCT thread_id FROM old_comments WHERE deleted_at IS NULL) summary
    INTO thread_ids, added_counts, removed_flags;
  ELSE
    WITH old_live AS (
      SELECT id, thread_id FROM old_comments WHERE deleted_at IS NULL
    ), new_live AS (
      SELECT id, thread_id FROM new_comments WHERE deleted_at IS NULL
    ), changes AS (
      SELECT thread_id, true AS is_added FROM (SELECT * FROM new_live EXCEPT SELECT * FROM old_live) added
      UNION ALL
      SELECT thread_id, false FROM (SELECT * FROM old_live EXCEPT SELECT * FROM new_live) removed
    )
    SELECT array_agg(thread_id ORDER BY thread_id), array_agg(added ORDER BY thread_id),
           array_agg(removed ORDER BY thread_id)
    FROM (
      SELECT thread_id, (count(*) FILTER (WHERE is_added))::INT AS added,
             bool_or(NOT is_added) AS removed
      FROM changes GROUP BY thread_id
    ) summary
    INTO thread_ids, added_counts, removed_flags;
  END IF;
  IF thread_ids IS NULL THEN
    RETURN NULL;
  END IF;

  -- Only removals can hide a flip from each other: two removers each see the
  -- other's comment as still live. An addition that misses a peer's
  -- uncommitted comment only marks the revision once more than needed, so an
  -- insert takes no thread lock.
  -- A transaction advisory lock per thread, never the thread row: a thread
  -- DELETE holds that row while its cascade waits on the comment rows a
  -- remover holds, so a row lock here closed a deadlock cycle. Locks are per
  -- key and taken in thread id order, as the ISS-12817 copy-group lock does
  -- (20261103180100); advisory_xact_lock_text_keys_in_order (ISS-11608) takes
  -- them in the array order given. Every comment removal in the API touches
  -- one thread per statement, and thread_id is the only foreign key that
  -- deletes comments, so a statement takes one lock-table slot per thread.
  IF TG_OP <> 'INSERT' THEN
    PERFORM advisory_xact_lock_text_keys_in_order(ARRAY(
      SELECT 'project_tree_sort_comments:' || t.id::text FROM comment_threads t
      JOIN unnest(thread_ids, removed_flags) AS touched(id, removed) ON touched.id = t.id
      WHERE touched.removed AND t.source IN ('NATIVE', 'LIVEBLOCKS')
      ORDER BY t.id
    ));
  END IF;

  -- A separate statement, so its snapshot sees peers that committed while the
  -- thread lock was waiting. Fixed-snapshot transactions conservatively
  -- invalidate. A thread's membership flipped when the statement only added
  -- or only removed there and no live comment remains beyond the ones it added.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    SELECT ARRAY(
      SELECT DISTINCT t.artifact_id FROM comment_threads t
      JOIN unnest(thread_ids) AS touched(id) ON touched.id = t.id
      WHERE t.source IN ('NATIVE', 'LIVEBLOCKS')
    ) INTO affected_artifacts;
  ELSE
    SELECT ARRAY(
      SELECT DISTINCT t.artifact_id
      FROM unnest(thread_ids, added_counts, removed_flags) AS touched(id, added, removed)
      JOIN comment_threads t ON t.id = touched.id
      WHERE t.source IN ('NATIVE', 'LIVEBLOCKS')
        AND (touched.added > 0) <> touched.removed
        AND NOT EXISTS (
          SELECT 1 FROM comments c
          WHERE c.thread_id = touched.id AND c.deleted_at IS NULL
          OFFSET touched.added
        )
    ) INTO affected_artifacts;
  END IF;
  IF cardinality(affected_artifacts) > 0 THEN
    PERFORM project_tree_mark_artifact_sorts(affected_artifacts, 'comments');
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER comments_project_tree_sort_insert
AFTER INSERT ON comments REFERENCING NEW TABLE AS new_comments
FOR EACH STATEMENT EXECUTE FUNCTION project_tree_sort_comment_membership_changed();
CREATE TRIGGER comments_project_tree_sort_delete
AFTER DELETE ON comments REFERENCING OLD TABLE AS old_comments
FOR EACH STATEMENT EXECUTE FUNCTION project_tree_sort_comment_membership_changed();
CREATE TRIGGER comments_project_tree_sort_update
AFTER UPDATE ON comments REFERENCING OLD TABLE AS old_comments NEW TABLE AS new_comments
FOR EACH STATEMENT EXECUTE FUNCTION project_tree_sort_comment_membership_changed();

CREATE FUNCTION project_tree_sort_relation_changed()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  ids UUID[];
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'artifact_links' THEN
      ids := ARRAY[
        CASE WHEN OLD.link_type = 'PRODUCES' THEN OLD.target_id END,
        CASE WHEN NEW.link_type = 'PRODUCES' THEN NEW.target_id END
      ];
    WHEN 'comment_threads' THEN
      ids := ARRAY[
        CASE WHEN OLD.source IN ('NATIVE', 'LIVEBLOCKS') THEN OLD.artifact_id END,
        CASE WHEN NEW.source IN ('NATIVE', 'LIVEBLOCKS') THEN NEW.artifact_id END
      ];
    WHEN 'pull_request_detail' THEN
      ids := ARRAY[OLD.branch_artifact_id, NEW.branch_artifact_id];
    ELSE
      ids := ARRAY[OLD.artifact_id, NEW.artifact_id];
  END CASE;
  IF EXISTS (SELECT 1 FROM unnest(ids) AS ids(id) WHERE id IS NOT NULL) THEN
    PERFORM project_tree_mark_artifact_sorts(ids, TG_ARGV[0]);
  END IF;
  RETURN NULL;
END;
$$;

-- Inserts and deletes are statement-level with a transition table, so a bulk
-- write (a seed, a createMany, a cascade from deleting artifacts or custom
-- fields) appends one mark per scope and source in one statement instead of
-- one INSERT per row. A transition table cannot take a column list or a second
-- event, so each table gets one INSERT and one DELETE trigger, and its
-- UPDATE OF trigger stays row-level. Marks only need to change the revision,
-- so one mark per scope carries the same information as one per row.
CREATE FUNCTION project_tree_sort_relation_rows_changed()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  ids UUID[];
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'artifact_links' THEN
      SELECT ARRAY(
        SELECT DISTINCT target_id FROM changed_rows
        WHERE link_type = 'PRODUCES' AND target_id IS NOT NULL
      ) INTO ids;
    WHEN 'pull_request_detail' THEN
      SELECT ARRAY(
        SELECT DISTINCT branch_artifact_id FROM changed_rows WHERE branch_artifact_id IS NOT NULL
      ) INTO ids;
    ELSE
      SELECT ARRAY(
        SELECT DISTINCT artifact_id FROM changed_rows WHERE artifact_id IS NOT NULL
      ) INTO ids;
  END CASE;
  IF cardinality(ids) > 0 THEN
    PERFORM project_tree_mark_artifact_sorts(ids, TG_ARGV[0]);
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER artifact_links_project_tree_sort_revision
AFTER UPDATE OF link_type, source_id, target_id, created_at ON artifact_links
FOR EACH ROW EXECUTE FUNCTION project_tree_sort_relation_changed('parent');
CREATE TRIGGER artifact_links_project_tree_sort_insert
AFTER INSERT ON artifact_links REFERENCING NEW TABLE AS changed_rows
FOR EACH STATEMENT EXECUTE FUNCTION project_tree_sort_relation_rows_changed('parent');
CREATE TRIGGER artifact_links_project_tree_sort_delete
AFTER DELETE ON artifact_links REFERENCING OLD TABLE AS changed_rows
FOR EACH STATEMENT EXECUTE FUNCTION project_tree_sort_relation_rows_changed('parent');
-- A bulk thread delete marks each artifact once, not once per thread row.
-- Transition tables cannot take a column list, so updates stay row-level.
CREATE FUNCTION project_tree_sort_comment_threads_deleted()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  ids UUID[];
BEGIN
  SELECT ARRAY(
    SELECT DISTINCT artifact_id FROM old_comment_threads WHERE source IN ('NATIVE', 'LIVEBLOCKS')
  ) INTO ids;
  IF cardinality(ids) > 0 THEN
    PERFORM project_tree_mark_artifact_sorts(ids, 'comments');
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER comment_threads_project_tree_sort_revision
AFTER UPDATE OF artifact_id, source ON comment_threads
FOR EACH ROW EXECUTE FUNCTION project_tree_sort_relation_changed('comments');
CREATE TRIGGER comment_threads_project_tree_sort_delete
AFTER DELETE ON comment_threads REFERENCING OLD TABLE AS old_comment_threads
FOR EACH STATEMENT EXECUTE FUNCTION project_tree_sort_comment_threads_deleted();
CREATE TRIGGER document_detail_project_tree_sort_revision
AFTER UPDATE OF latest_version, artifact_id ON document_detail
FOR EACH ROW EXECUTE FUNCTION project_tree_sort_relation_changed('version');
CREATE TRIGGER document_detail_project_tree_sort_insert
AFTER INSERT ON document_detail REFERENCING NEW TABLE AS changed_rows
FOR EACH STATEMENT EXECUTE FUNCTION project_tree_sort_relation_rows_changed('version');
CREATE TRIGGER document_detail_project_tree_sort_delete
AFTER DELETE ON document_detail REFERENCING OLD TABLE AS changed_rows
FOR EACH STATEMENT EXECUTE FUNCTION project_tree_sort_relation_rows_changed('version');
CREATE TRIGGER branch_detail_project_tree_sort_revision
AFTER UPDATE OF repository_id, repository_full_name, artifact_id ON branch_detail
FOR EACH ROW EXECUTE FUNCTION project_tree_sort_relation_changed('status');
CREATE TRIGGER branch_detail_project_tree_sort_insert
AFTER INSERT ON branch_detail REFERENCING NEW TABLE AS changed_rows
FOR EACH STATEMENT EXECUTE FUNCTION project_tree_sort_relation_rows_changed('status');
CREATE TRIGGER branch_detail_project_tree_sort_delete
AFTER DELETE ON branch_detail REFERENCING OLD TABLE AS changed_rows
FOR EACH STATEMENT EXECUTE FUNCTION project_tree_sort_relation_rows_changed('status');
CREATE TRIGGER pull_request_detail_project_tree_sort_revision
AFTER UPDATE OF branch_artifact_id, repository_id, repository_full_name,
  number, pr_state, is_draft, github_created_at, merged_at, closed_at, title, html_url,
  review_decision, additions, deletions, changed_files, last_verified_at ON pull_request_detail
FOR EACH ROW EXECUTE FUNCTION project_tree_sort_relation_changed('status');
CREATE TRIGGER pull_request_detail_project_tree_sort_insert
AFTER INSERT ON pull_request_detail REFERENCING NEW TABLE AS changed_rows
FOR EACH STATEMENT EXECUTE FUNCTION project_tree_sort_relation_rows_changed('status');
CREATE TRIGGER pull_request_detail_project_tree_sort_delete
AFTER DELETE ON pull_request_detail REFERENCING OLD TABLE AS changed_rows
FOR EACH STATEMENT EXECUTE FUNCTION project_tree_sort_relation_rows_changed('status');

-- The statement-level twin of project_tree_sort_shared_input_changed below,
-- for inserts and deletes: one set-based INSERT of distinct marks.
CREATE FUNCTION project_tree_sort_shared_rows_changed()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  input_source TEXT := TG_ARGV[0];
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'custom_field_enum_options' THEN
      INSERT INTO project_tree_sort_marks (organization_id, scope_id, source)
      SELECT DISTINCT f.organization_id, f.id, input_source
      FROM custom_fields f JOIN organizations o ON o.id = f.organization_id
      WHERE f.id IN (SELECT custom_field_id FROM changed_rows);
    WHEN 'custom_field_values' THEN
      INSERT INTO project_tree_sort_marks (organization_id, scope_id, source)
      SELECT DISTINCT v.organization_id, v.custom_field_id, input_source
      FROM changed_rows v JOIN organizations o ON o.id = v.organization_id
      WHERE v.entity_type = 'DOCUMENT' AND v.custom_field_id IS NOT NULL;
    WHEN 'custom_fields' THEN
      INSERT INTO project_tree_sort_marks (organization_id, scope_id, source)
      SELECT DISTINCT f.organization_id, f.id, input_source
      FROM changed_rows f JOIN organizations o ON o.id = f.organization_id;
    ELSE
      INSERT INTO project_tree_sort_marks (organization_id, scope_id, source)
      SELECT DISTINCT u.organization_id, u.organization_id, input_source
      FROM changed_rows u JOIN organizations o ON o.id = u.organization_id;
  END CASE;
  RETURN NULL;
END;
$$;

CREATE FUNCTION project_tree_sort_shared_input_changed()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  input_source TEXT := TG_ARGV[0];
  field_record RECORD;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'custom_field_enum_options' THEN
      FOR field_record IN
        SELECT id, organization_id FROM custom_fields WHERE id IN (OLD.custom_field_id, NEW.custom_field_id)
        ORDER BY organization_id, id
      LOOP
        PERFORM project_tree_mark_sort(field_record.organization_id, field_record.id, input_source);
      END LOOP;
    WHEN 'custom_field_values' THEN
      IF OLD.entity_type = 'DOCUMENT' THEN
        PERFORM project_tree_mark_sort(OLD.organization_id, OLD.custom_field_id, input_source);
      END IF;
      IF NEW.entity_type = 'DOCUMENT' THEN
        PERFORM project_tree_mark_sort(NEW.organization_id, NEW.custom_field_id, input_source);
      END IF;
    WHEN 'custom_fields' THEN
      PERFORM project_tree_mark_sort(OLD.organization_id, OLD.id, input_source);
      PERFORM project_tree_mark_sort(NEW.organization_id, NEW.id, input_source);
    ELSE
      PERFORM project_tree_mark_sort(OLD.organization_id, OLD.organization_id, input_source);
      PERFORM project_tree_mark_sort(NEW.organization_id, NEW.organization_id, input_source);
  END CASE;
  RETURN NULL;
END;
$$;

CREATE TRIGGER users_project_tree_sort_revision
AFTER UPDATE OF first_name, last_name, email, organization_id ON users
FOR EACH ROW EXECUTE FUNCTION project_tree_sort_shared_input_changed('people');
CREATE TRIGGER users_project_tree_sort_insert
AFTER INSERT ON users REFERENCING NEW TABLE AS changed_rows
FOR EACH STATEMENT EXECUTE FUNCTION project_tree_sort_shared_rows_changed('people');
CREATE TRIGGER users_project_tree_sort_delete
AFTER DELETE ON users REFERENCING OLD TABLE AS changed_rows
FOR EACH STATEMENT EXECUTE FUNCTION project_tree_sort_shared_rows_changed('people');
CREATE TRIGGER custom_fields_project_tree_sort_revision
AFTER UPDATE OF field_type, entity_types, show_in_table, is_sortable ON custom_fields
FOR EACH ROW EXECUTE FUNCTION project_tree_sort_shared_input_changed('field');
CREATE TRIGGER custom_fields_project_tree_sort_insert
AFTER INSERT ON custom_fields REFERENCING NEW TABLE AS changed_rows
FOR EACH STATEMENT EXECUTE FUNCTION project_tree_sort_shared_rows_changed('field');
CREATE TRIGGER custom_fields_project_tree_sort_delete
AFTER DELETE ON custom_fields REFERENCING OLD TABLE AS changed_rows
FOR EACH STATEMENT EXECUTE FUNCTION project_tree_sort_shared_rows_changed('field');
CREATE TRIGGER custom_field_enum_options_project_tree_sort_revision
AFTER UPDATE OF custom_field_id, name, sort_order ON custom_field_enum_options
FOR EACH ROW EXECUTE FUNCTION project_tree_sort_shared_input_changed('field');
CREATE TRIGGER custom_field_enum_options_project_tree_sort_insert
AFTER INSERT ON custom_field_enum_options REFERENCING NEW TABLE AS changed_rows
FOR EACH STATEMENT EXECUTE FUNCTION project_tree_sort_shared_rows_changed('field');
CREATE TRIGGER custom_field_enum_options_project_tree_sort_delete
AFTER DELETE ON custom_field_enum_options REFERENCING OLD TABLE AS changed_rows
FOR EACH STATEMENT EXECUTE FUNCTION project_tree_sort_shared_rows_changed('field');
CREATE TRIGGER custom_field_values_project_tree_sort_revision
AFTER UPDATE OF custom_field_id, entity_id, entity_type, display_value,
  number_value, date_value, enum_value_id, people_value_ids, multi_enum_value_ids ON custom_field_values
FOR EACH ROW EXECUTE FUNCTION project_tree_sort_shared_input_changed('field');
CREATE TRIGGER custom_field_values_project_tree_sort_insert
AFTER INSERT ON custom_field_values REFERENCING NEW TABLE AS changed_rows
FOR EACH STATEMENT EXECUTE FUNCTION project_tree_sort_shared_rows_changed('field');
CREATE TRIGGER custom_field_values_project_tree_sort_delete
AFTER DELETE ON custom_field_values REFERENCING OLD TABLE AS changed_rows
FOR EACH STATEMENT EXECUTE FUNCTION project_tree_sort_shared_rows_changed('field');
CREATE TRIGGER github_installations_project_tree_sort_revision
AFTER UPDATE OF organization_id ON github_installations
FOR EACH ROW WHEN (OLD.organization_id IS DISTINCT FROM NEW.organization_id)
EXECUTE FUNCTION project_tree_sort_shared_input_changed('repository');

CREATE FUNCTION project_tree_sort_repository_changed()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  owner_record RECORD;
BEGIN
  FOR owner_record IN
    SELECT i.organization_id FROM github_installations i
    WHERE i.id IN (OLD.installation_id, NEW.installation_id) AND i.organization_id IS NOT NULL
    ORDER BY i.organization_id
  LOOP
    PERFORM project_tree_mark_sort(owner_record.organization_id, owner_record.organization_id, 'repository');
  END LOOP;
  -- Identity equality may also use a repo retained from a prior installation.
  PERFORM project_tree_mark_artifact_sorts(ARRAY(
    SELECT branch_artifact_id FROM pull_request_detail WHERE repository_id = OLD.id
    UNION
    SELECT artifact_id FROM branch_detail WHERE repository_id = OLD.id
  ), 'status');
  RETURN NULL;
END;
$$;

CREATE TRIGGER github_installation_repositories_project_tree_sort_revision
AFTER UPDATE OF installation_id, github_repo_id, full_name ON github_installation_repositories
FOR EACH ROW WHEN (ROW(OLD.installation_id, OLD.github_repo_id, OLD.full_name)
  IS DISTINCT FROM ROW(NEW.installation_id, NEW.github_repo_id, NEW.full_name))
EXECUTE FUNCTION project_tree_sort_repository_changed();

COMMIT;
