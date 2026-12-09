-- ISS-14320 (Daveth Oakhurst ruling, 2026-11-17, for ISS-14191 / PR #9912):
-- refresh table statistics before the project hierarchy walk when ONE
-- statement changed many rows.
--
-- Why: `refresh_project_hierarchy_projection` (migration
-- 20261022022500_prd726_project_hierarchy_projection) runs from the AFTER
-- statement triggers below. Right after one statement moves or inserts
-- thousands of rows, the planner still holds the statistics from before it, so
-- the walk is planned for a near-empty project. Measured on a 25,500-artifact
-- move (ISS-14320): an in-transaction `ANALYZE artifacts, artifact_links` took
-- 223 ms and dropped the reachability walk from 100,565 ms to 795 ms and the
-- projection update from 233,443 ms to 81 ms.
--
-- Normal edits never pay it: the ANALYZE runs only when the triggering
-- statement's transition table holds at least
-- `analyze_hierarchy_tables_after_bulk_change`'s threshold of rows, and only
-- once the trigger has a project to refresh.
--
-- Hand-written: Prisma cannot express functions or triggers. The two trigger
-- functions are replaced with their 20261022022500 bodies unchanged except for
-- the row count, the gate call before the refresh loop, and (links) the
-- project set read into an array first so the gate runs only when it is not
-- empty; no later migration redefines them. CREATE OR REPLACE FUNCTION takes no
-- table lock, and the triggers that call them are unchanged.

-- ONE TRANSACTION (explicit, as other trigger migrations here do): PUBLIC is
-- granted EXECUTE on a new function by default, so the CREATE, the pinned
-- search_path and the REVOKE commit together and no session ever sees a
-- callable definer with PUBLIC access or an unpinned path.
BEGIN;

-- ANALYZE inside a transaction block is allowed (only VACUUM is not) and sees
-- the calling transaction's own rows. PostgreSQL 16 lets only the table's
-- owner, the database owner or a superuser analyze a table (no MAINTAIN
-- privilege before 17), and the runtime roles are none of those: the migrator
-- role owns every table (`vercel_migrator` since ISS-5978,
-- packages/database/scripts/ownership-preflight.ts), while the API writes as
-- `vercel_iam` (Vercel) or `api_ecs` (ECS, ISS-13318). Run as them, ANALYZE
-- would warn and skip. So the ANALYZE itself lives in a narrow SECURITY
-- DEFINER function, owned by whichever role runs this migration (the migrator
-- in every deployed environment, the one owning role in CI and locally): no
-- parameters, no dynamic SQL, the two tables named literally.
--
-- Its search_path is set explicitly to `pg_catalog, <this migration's
-- schema>, pg_temp` (the DO block after it): left unlisted, the caller's
-- temporary schema is searched FIRST for relation names, so a caller could
-- shadow pg_class or the two tables with temporary objects that would then be
-- read, and their functions run, as the owner. The schema is the one this
-- migration runs in, read with current_schema() (a preview's own schema for a
-- preview, set by Prisma's `?schema=` or the replay's `SET search_path`), never
-- a hard-coded public. Catalog names in the body are qualified as well.
--
-- `lock_timeout` is set on that function only: ANALYZE takes SHARE UPDATE
-- EXCLUSIVE on each table until the transaction ends, which another bulk
-- statement's ANALYZE, a VACUUM or a CREATE INDEX CONCURRENTLY may already
-- hold. Waiting for it could deadlock against the project rank advisory lock a
-- refresh takes (lockProjectRank, then a bulk sort-order UPDATE), so a busy
-- lock skips the ANALYZE instead and the write proceeds on the old statistics.
CREATE FUNCTION analyze_hierarchy_tables_as_owner()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET lock_timeout = '100ms'
AS $$
BEGIN
  -- The function's owner is fixed when it is created, while the tables'
  -- owner can move later (a role cutover such as ISS-5978's). ANALYZE by a
  -- role that does not own a table only warns and skips, which nothing would
  -- see, so a mismatch is raised here instead and the gate logs the skip.
  -- Inside SECURITY DEFINER, current_user is this function's owner.
  IF NOT (
    SELECT bool_and(pg_catalog.pg_has_role(current_user, c.relowner, 'USAGE'))
    FROM pg_catalog.pg_class c
    WHERE c.oid IN ('artifacts'::regclass, 'artifact_links'::regclass)
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = 'insufficient_privilege',
      MESSAGE = 'analyze_hierarchy_tables_as_owner() is owned by a role that does not own artifacts and artifact_links';
  END IF;
  ANALYZE artifacts, artifact_links;
END;
$$;

-- destructive-migration-ok(dynamic-sql): the EXECUTE in the DO block below only pins analyze_hierarchy_tables_as_owner()'s search_path to pg_catalog, this migration's own schema (current_schema() through %I) and pg_temp (ISS-14320); it changes no table and no data
DO $$
BEGIN
  EXECUTE format(
    'ALTER FUNCTION analyze_hierarchy_tables_as_owner() SET search_path = pg_catalog, %I, pg_temp',
    current_schema()
  );
END;
$$;

-- Only the runtime roles may call it. A role a given environment lacks (CI and
-- local run as one owning role) is skipped rather than failing the migration.
REVOKE EXECUTE ON FUNCTION analyze_hierarchy_tables_as_owner() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vercel_iam') THEN
    GRANT EXECUTE ON FUNCTION analyze_hierarchy_tables_as_owner() TO vercel_iam;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'api_ecs') THEN
    GRANT EXECUTE ON FUNCTION analyze_hierarchy_tables_as_owner() TO api_ecs;
  END IF;
END;
$$;

-- The gate every trigger calls, run as the writer. The ANALYZE is skipped,
-- never fatal: a busy lock, a writer role without EXECUTE, or a definer whose
-- owner no longer owns the tables (all above) leaves a server log line naming
-- ISS-14320, and the trigger refreshes as before.
CREATE FUNCTION analyze_hierarchy_tables_after_bulk_change(changed_row_count BIGINT)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
  -- ISS-14191 / ISS-14320: the row count at which one statement's change is a
  -- bulk change worth fresh statistics (about 1,000 rows, per the ruling).
  bulk_change_row_threshold CONSTANT BIGINT := 1000;
BEGIN
  IF changed_row_count < bulk_change_row_threshold THEN
    RETURN;
  END IF;
  BEGIN
    PERFORM analyze_hierarchy_tables_as_owner();
  EXCEPTION
    WHEN lock_not_available THEN
      RAISE LOG 'ISS-14320: skipped ANALYZE before a bulk hierarchy refresh of % rows: a table lock was busy', changed_row_count;
    WHEN insufficient_privilege THEN
      RAISE LOG 'ISS-14320: skipped ANALYZE before a bulk hierarchy refresh of % rows as %: %', changed_row_count, current_user, SQLERRM;
  END;
END;
$$;

CREATE OR REPLACE FUNCTION refresh_project_hierarchy_after_artifact_change()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  affected_projects UUID[];
  affected_project UUID;
  changed_row_count BIGINT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT array_agg(DISTINCT project_id ORDER BY project_id), count(*)
    INTO affected_projects, changed_row_count
    FROM changed_rows
    WHERE project_id IS NOT NULL;
  ELSIF TG_OP = 'DELETE' THEN
    SELECT array_agg(DISTINCT project_id ORDER BY project_id), count(*)
    INTO affected_projects, changed_row_count
    FROM previous_rows
    WHERE project_id IS NOT NULL;
  ELSE
    SELECT array_agg(DISTINCT project_id ORDER BY project_id),
      count(DISTINCT moved_id)
    INTO affected_projects, changed_row_count
    FROM (
      SELECT after.id AS moved_id,
        unnest(ARRAY[before.project_id, after.project_id]) AS project_id
      FROM previous_rows before
      JOIN changed_rows after ON after.id = before.id
      WHERE (before.organization_id, before.project_id, before.type,
             before.sort_order, before.created_at)
        IS DISTINCT FROM
            (after.organization_id, after.project_id, after.type,
             after.sort_order, after.created_at)
    ) moved
    WHERE project_id IS NOT NULL;
  END IF;
  IF affected_projects IS NOT NULL THEN
    PERFORM analyze_hierarchy_tables_after_bulk_change(changed_row_count);
  END IF;
  FOREACH affected_project IN ARRAY COALESCE(affected_projects, ARRAY[]::uuid[])
  LOOP
    PERFORM refresh_project_hierarchy_projection(affected_project);
  END LOOP;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION refresh_project_hierarchy_after_link_change()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  endpoint_ids UUID[];
  affected_projects UUID[];
  affected_project UUID;
  changed_row_count BIGINT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT array_agg(endpoint), count(DISTINCT changed_rows.id)
    INTO endpoint_ids, changed_row_count
    FROM changed_rows, unnest(ARRAY[source_id, target_id]) AS endpoint
    WHERE link_type = 'PRODUCES'::"LinkType";
  ELSIF TG_OP = 'DELETE' THEN
    SELECT array_agg(endpoint), count(DISTINCT previous_rows.id)
    INTO endpoint_ids, changed_row_count
    FROM previous_rows, unnest(ARRAY[source_id, target_id]) AS endpoint
    WHERE link_type = 'PRODUCES'::"LinkType";
  ELSE
    SELECT array_agg(endpoint), count(DISTINCT after.id)
    INTO endpoint_ids, changed_row_count
    FROM previous_rows before
    JOIN changed_rows after ON after.id = before.id
    CROSS JOIN LATERAL unnest(ARRAY[
      CASE WHEN before.link_type = 'PRODUCES'::"LinkType" THEN before.source_id END,
      CASE WHEN before.link_type = 'PRODUCES'::"LinkType" THEN before.target_id END,
      CASE WHEN after.link_type = 'PRODUCES'::"LinkType" THEN after.source_id END,
      CASE WHEN after.link_type = 'PRODUCES'::"LinkType" THEN after.target_id END
    ]) AS endpoint
    WHERE endpoint IS NOT NULL
      AND (before.organization_id, before.source_id, before.target_id,
           before.link_type, before.sort_order, before.metadata, before.created_at)
        IS DISTINCT FROM
          (after.organization_id, after.source_id, after.target_id,
           after.link_type, after.sort_order, after.metadata, after.created_at);
  END IF;
  IF endpoint_ids IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT array_agg(DISTINCT project_id ORDER BY project_id)
  INTO affected_projects
  FROM artifacts
  WHERE id = ANY(endpoint_ids)
    AND project_id IS NOT NULL;
  IF affected_projects IS NULL THEN
    RETURN NULL;
  END IF;
  PERFORM analyze_hierarchy_tables_after_bulk_change(changed_row_count);
  FOREACH affected_project IN ARRAY affected_projects
  LOOP
    PERFORM refresh_project_hierarchy_projection(affected_project);
  END LOOP;
  RETURN NULL;
END;
$$;

COMMIT;
