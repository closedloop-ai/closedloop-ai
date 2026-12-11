-- ISS-13034 (PLN-2230 T-5.2): the writers of the stored Sessions-list columns
-- that 20261030130000 added. Runs as one transaction (its bodies are
-- dollar-quoted); the CREATE TRIGGERs take SHARE ROW EXCLUSIVE on
-- `session_detail`, `artifacts` and `users` until it commits, which is as long
-- as it takes to create its four triggers.
--
-- `apps/api/__tests__/integration/session-detail-list-columns-parity.integration.test.ts`
-- checks every column against its TypeScript derivation after each writer
-- path.
--
-- WHO WRITES THE COLUMNS.
--   * `organization_id` is set by every insert in the API
--     (session-write-service.ts, session-slice-detail-write.ts). The row
--     trigger fills it from the artifact when a writer leaves it out: that is
--     the bundle still serving while production migrates, whose inserts do not
--     name the column. A row naming an organization other than its artifact's
--     is refused. An UPDATE that names `organization_id` but none of the
--     columns the row trigger below watches reaches a second row trigger,
--     BEFORE UPDATE OF `organization_id`, with the same fill and refusal. Its
--     WHEN admits only statements issued outside a trigger
--     (pg_trigger_depth() = 0), because the artifacts trigger below moves the
--     column with its artifact, and only rows that already carry an
--     organization, so the backfill's fill of NULL rows (20261030130200) does
--     not look each artifact up a second time. From 20261030130300 on, every
--     row carries one.
--   * The three derived columns read other tables, so only triggers write them:
--       - BEFORE INSERT, or UPDATE OF artifact_id / updated_at /
--         session_ended_at, on `session_detail`, row-level. A Prisma update
--         always sets `updated_at` (`@updatedAt`).
--       - AFTER UPDATE on `artifacts`, statement-level over transition tables.
--         Reacts to `organization_id`, `assignee_id`, `status` and
--         `updated_at` of a SESSION artifact. A deleted user reaches it through
--         the `assignee_id` ON DELETE SET NULL action.
--       - AFTER UPDATE on `users`, statement-level over transition tables.
--         Reacts to `first_name`, `last_name` and `email`.
--     PostgreSQL refuses a column list on an UPDATE trigger with transition
--     tables, so the two statement-level functions compare old and new rows
--     themselves, as PRD-726's `refresh_project_hierarchy_after_artifact_change`
--     does (migration 20261022022500), and write only rows whose value
--     changes.
--   * The statement-level functions write only the stored columns, so they do
--     not re-fire the first row trigger, the `organization_id` trigger's WHEN
--     skips them, and they leave `updated_at` alone.
--
-- `duration_end_at` IS NULL FOR AN ENDED SESSION WITHOUT AN END as well as for
-- a running one. The TypeScript rule has no span for the first and measures the
-- second to now, so a reader computing a duration also needs
-- `artifacts.status`.
--
-- THE OWNER TEXT. `displayUserName` joins the non-empty name parts with one
-- space, trims the result with JavaScript `trim()`, and falls back to the email
-- when nothing is left; `resolveOwnerSortKey` lower-cases it. `btrim` is given
-- JavaScript's whitespace set, because its default trims only spaces. `lower`
-- runs under the ICU root collation, which applies Unicode full case mapping as
-- `toLowerCase()` does.
--
-- The users trigger joins sessions on the user's own organization, so it reads
-- `artifacts` through an (organization_id, assignee_id, ...) index. An assignee
-- is a user of the session's organization. It locks the renamed user's session
-- artifacts in a statement of its own before updating `session_detail` in a
-- second one, whose fresh snapshot sees a reassignment committed while it
-- waited, so a rename never writes its name onto a session that moved to
-- someone else. Its locks go users, artifacts, `session_detail`; the artifacts
-- trigger holds its artifact rows before it writes `session_detail`. The
-- opposite race stays open: a reassignment racing a rename of the NEW assignee
-- can store that user's previous name, and the owner key keeps it until the
-- session's next write.
--
-- WRITE COST, measured on PostgreSQL 16.15 over 1,000,000 seeded sessions: a
-- 50,000-row `session_detail` INSERT took 4.33 s with the row trigger and
-- 2.53 s without it (about 36 us per row); 2,000 single-row session status
-- UPDATEs on `artifacts` took 791 ms with the statement trigger and 585 ms
-- without it (about 0.1 ms per statement); 2,000 single-row `session_detail`
-- UPDATEs showed no difference beyond run-to-run noise.
--
-- ROLLBACK. Reverting the PR leaves these in place, and nothing reads the
-- columns. To remove the write cost, a forward migration drops the four
-- triggers, then the six functions.
SET lock_timeout = '5s';

-- `filter(Boolean)` drops NULL and '' parts; `trim()` strips the JavaScript
-- whitespace set; `|| email` falls back when nothing is left. No assignee
-- (every argument NULL) yields NULL.
CREATE OR REPLACE FUNCTION session_detail_owner_sort_key(
  first_name TEXT,
  last_name TEXT,
  email TEXT
)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT lower(
    COALESCE(
      NULLIF(
        btrim(
          concat_ws(' ', NULLIF(first_name, ''), NULLIF(last_name, '')),
          E' \t\n\u000B\f\r                 　﻿'
        ),
        ''
      ),
      email
    ) COLLATE "und-x-icu"
  )
$$;

-- Running means `normalizeSessionStatus` answers `active`: every stored value
-- other than exactly `inactive` or `error`, since that fold fails open.
CREATE OR REPLACE FUNCTION session_detail_duration_end_at(
  status TEXT,
  session_ended_at TIMESTAMP
)
RETURNS TIMESTAMP
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT CASE
    WHEN status IN ('inactive', 'error') THEN session_ended_at
  END
$$;

CREATE OR REPLACE FUNCTION session_detail_list_columns_before_write()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  artifact_organization_id UUID;
  artifact_status TEXT;
  artifact_updated_at TIMESTAMP;
  owner_first_name TEXT;
  owner_last_name TEXT;
  owner_email TEXT;
BEGIN
  SELECT a."organization_id", a."status", a."updated_at",
         u."first_name", u."last_name", u."email"
    INTO artifact_organization_id, artifact_status, artifact_updated_at,
         owner_first_name, owner_last_name, owner_email
    FROM "artifacts" AS a
    LEFT JOIN "users" AS u ON u."id" = a."assignee_id"
   WHERE a."id" = NEW."artifact_id";
  IF NOT FOUND THEN
    -- The artifact foreign key refuses this row after the trigger returns.
    RETURN NEW;
  END IF;
  IF NEW."organization_id" IS NULL THEN
    NEW."organization_id" := artifact_organization_id;
  ELSIF NEW."organization_id" <> artifact_organization_id THEN
    RAISE EXCEPTION
      'session_detail % names organization %, but its artifact belongs to organization %',
      NEW."artifact_id", NEW."organization_id", artifact_organization_id
      USING ERRCODE = 'check_violation';
  END IF;
  NEW."owner_sort_key" :=
    session_detail_owner_sort_key(owner_first_name, owner_last_name, owner_email);
  NEW."record_updated_at" := GREATEST(NEW."updated_at", artifact_updated_at);
  NEW."duration_end_at" :=
    session_detail_duration_end_at(artifact_status, NEW."session_ended_at");
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION session_detail_list_columns_after_artifact_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SET plan_cache_mode = force_custom_plan
AS $$
BEGIN
  -- `updated_at` and `session_ended_at` are read from `sd`, the row being
  -- updated: when this UPDATE waits on a concurrent `session_detail` write,
  -- READ COMMITTED re-evaluates it against the committed row, while a copy
  -- taken in the subquery would keep the older snapshot's values. The owner
  -- key is recomputed only when `assignee_id` changed, for the same reason:
  -- otherwise `sd` keeps its own, which a rename this UPDATE waited on may
  -- have just written.
  UPDATE "session_detail" AS sd
     SET "organization_id" = fresh."organization_id",
         "owner_sort_key" = CASE
           WHEN fresh."assignee_changed" THEN fresh."owner_sort_key"
           ELSE sd."owner_sort_key"
         END,
         "record_updated_at" = GREATEST(sd."updated_at", fresh."updated_at"),
         "duration_end_at" =
           session_detail_duration_end_at(fresh."status", sd."session_ended_at")
    FROM (
      SELECT after."id" AS "artifact_id",
             after."organization_id",
             after."status",
             after."updated_at",
             before."assignee_id" IS DISTINCT FROM after."assignee_id"
               AS "assignee_changed",
             session_detail_owner_sort_key(
               u."first_name", u."last_name", u."email"
             ) AS "owner_sort_key"
        FROM changed_rows AS after
        JOIN previous_rows AS before ON before."id" = after."id"
        LEFT JOIN "users" AS u ON u."id" = after."assignee_id"
       WHERE after."type" = 'SESSION'::"ArtifactType"
         AND (before."organization_id", before."assignee_id", before."status",
              before."updated_at")
             IS DISTINCT FROM
             (after."organization_id", after."assignee_id", after."status",
              after."updated_at")
    ) AS fresh
   WHERE sd."artifact_id" = fresh."artifact_id"
     AND (
       (fresh."assignee_changed"
        AND sd."owner_sort_key" IS DISTINCT FROM fresh."owner_sort_key")
       OR (sd."organization_id", sd."record_updated_at", sd."duration_end_at")
          IS DISTINCT FROM
          (fresh."organization_id",
           GREATEST(sd."updated_at", fresh."updated_at"),
           session_detail_duration_end_at(fresh."status", sd."session_ended_at"))
     );
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION session_detail_list_columns_after_user_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SET plan_cache_mode = force_custom_plan
AS $$
BEGIN
  -- A separate statement, so the UPDATE below takes a fresh snapshot once the
  -- locks are held: a session reassigned while this waited is skipped here and
  -- no longer joins below.
  PERFORM 1
     FROM changed_rows AS after
     JOIN previous_rows AS before ON before."id" = after."id"
     JOIN "artifacts" AS a
       ON a."organization_id" = after."organization_id"
      AND a."assignee_id" = after."id"
      AND a."type" = 'SESSION'::"ArtifactType"
    WHERE (before."first_name", before."last_name", before."email")
          IS DISTINCT FROM
          (after."first_name", after."last_name", after."email")
      FOR NO KEY UPDATE OF a;
  UPDATE "session_detail" AS sd
     SET "owner_sort_key" = fresh."owner_sort_key"
    FROM (
      SELECT a."id" AS "artifact_id",
             session_detail_owner_sort_key(
               after."first_name", after."last_name", after."email"
             ) AS "owner_sort_key"
        FROM changed_rows AS after
        JOIN previous_rows AS before ON before."id" = after."id"
        JOIN "artifacts" AS a
          ON a."organization_id" = after."organization_id"
         AND a."assignee_id" = after."id"
         AND a."type" = 'SESSION'::"ArtifactType"
       WHERE (before."first_name", before."last_name", before."email")
             IS DISTINCT FROM
             (after."first_name", after."last_name", after."email")
    ) AS fresh
   WHERE sd."artifact_id" = fresh."artifact_id"
     AND sd."owner_sort_key" IS DISTINCT FROM fresh."owner_sort_key";
  RETURN NULL;
END;
$$;

-- The organization fill and refusal of
-- `session_detail_list_columns_before_write`, for an UPDATE naming
-- `organization_id` but none of the columns that trigger watches.
CREATE OR REPLACE FUNCTION session_detail_organization_before_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  artifact_organization_id UUID;
BEGIN
  SELECT a."organization_id"
    INTO artifact_organization_id
    FROM "artifacts" AS a
   WHERE a."id" = NEW."artifact_id";
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF NEW."organization_id" IS NULL THEN
    NEW."organization_id" := artifact_organization_id;
  ELSIF NEW."organization_id" <> artifact_organization_id THEN
    RAISE EXCEPTION
      'session_detail % names organization %, but its artifact belongs to organization %',
      NEW."artifact_id", NEW."organization_id", artifact_organization_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER session_detail_list_columns_before_write
BEFORE INSERT OR UPDATE OF "artifact_id", "updated_at", "session_ended_at"
ON "session_detail"
FOR EACH ROW
EXECUTE FUNCTION session_detail_list_columns_before_write();

CREATE OR REPLACE TRIGGER session_detail_organization_before_update
BEFORE UPDATE OF "organization_id"
ON "session_detail"
FOR EACH ROW
WHEN (pg_trigger_depth() = 0 AND OLD."organization_id" IS NOT NULL)
EXECUTE FUNCTION session_detail_organization_before_update();

CREATE OR REPLACE TRIGGER artifacts_session_detail_list_columns_update
AFTER UPDATE ON "artifacts"
REFERENCING OLD TABLE AS previous_rows NEW TABLE AS changed_rows
FOR EACH STATEMENT
EXECUTE FUNCTION session_detail_list_columns_after_artifact_update();

CREATE OR REPLACE TRIGGER users_session_detail_list_columns_update
AFTER UPDATE ON "users"
REFERENCING OLD TABLE AS previous_rows NEW TABLE AS changed_rows
FOR EACH STATEMENT
EXECUTE FUNCTION session_detail_list_columns_after_user_update();

RESET lock_timeout;
