-- ISS-13034 (PLN-2230 T-6.3): stop maintaining `session_detail.duration_end_at`
-- (operator ruling, Kerensa Whitlock, 2026-11-02). Nothing has read it since #9450:
-- the compiled Sessions list derives Duration from `artifacts.status` and
-- `session_ended_at` (`sessionDurationMsSql`).
--
-- Hand-written: Prisma cannot express triggers. The schema marks the field
-- `@ignore`, so the client neither selects nor writes it.
--
-- WHY THE COLUMN STAYS. `scripts/lint/check-destructive-migrations.ts`
-- (FEA-3331) refuses a DROP COLUMN for a column the base branch's schema still
-- declares: production migrates before the new bundle serves, and the bundle
-- still serving selects every scalar `SessionDetail` field by default, so a
-- same-release drop would fail its session reads and writes with 42703. The
-- physical DROP COLUMN ships in a release after this one, when the base schema
-- no longer declares it.
--
-- WHAT CHANGES.
--   * `session_detail_list_columns_before_write` no longer derives the column
--     and no longer reads the artifact's status.
--   * Its trigger no longer watches `session_ended_at`, the input only that
--     derivation read.
--   * `session_detail_list_columns_after_artifact_update` no longer writes the
--     column, and a status change alone no longer reaches its UPDATE.
--   * `session_detail_duration_end_at` is dropped; only those two bodies
--     called it.
-- Every other body and trigger of 20261030130100 is unchanged.
SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION session_detail_list_columns_before_write()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  artifact_organization_id UUID;
  artifact_updated_at TIMESTAMP;
  owner_first_name TEXT;
  owner_last_name TEXT;
  owner_email TEXT;
BEGIN
  SELECT a."organization_id", a."updated_at",
         u."first_name", u."last_name", u."email"
    INTO artifact_organization_id, artifact_updated_at,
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
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION session_detail_list_columns_after_artifact_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SET plan_cache_mode = force_custom_plan
AS $$
BEGIN
  -- `updated_at` is read from `sd`, the row being updated: when this UPDATE
  -- waits on a concurrent `session_detail` write, READ COMMITTED re-evaluates
  -- it against the committed row, while a copy taken in the subquery would
  -- keep the older snapshot's values. The owner key is recomputed only when
  -- `assignee_id` changed, for the same reason: otherwise `sd` keeps its own,
  -- which a rename this UPDATE waited on may have just written.
  UPDATE "session_detail" AS sd
     SET "organization_id" = fresh."organization_id",
         "owner_sort_key" = CASE
           WHEN fresh."assignee_changed" THEN fresh."owner_sort_key"
           ELSE sd."owner_sort_key"
         END,
         "record_updated_at" = GREATEST(sd."updated_at", fresh."updated_at")
    FROM (
      SELECT after."id" AS "artifact_id",
             after."organization_id",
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
         AND (before."organization_id", before."assignee_id",
              before."updated_at")
             IS DISTINCT FROM
             (after."organization_id", after."assignee_id",
              after."updated_at")
    ) AS fresh
   WHERE sd."artifact_id" = fresh."artifact_id"
     AND (
       (fresh."assignee_changed"
        AND sd."owner_sort_key" IS DISTINCT FROM fresh."owner_sort_key")
       OR (sd."organization_id", sd."record_updated_at")
          IS DISTINCT FROM
          (fresh."organization_id",
           GREATEST(sd."updated_at", fresh."updated_at"))
     );
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER session_detail_list_columns_before_write
BEFORE INSERT OR UPDATE OF "artifact_id", "updated_at"
ON "session_detail"
FOR EACH ROW
EXECUTE FUNCTION session_detail_list_columns_before_write();

DROP FUNCTION session_detail_duration_end_at(TEXT, TIMESTAMP);

RESET lock_timeout;
