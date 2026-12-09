-- ISS-12817 (PLN-2251 M1, D-2, D-3): the writers of
-- `session_detail.canonical_copy_id`. Hand-written: Prisma cannot express a
-- trigger, so `prisma migrate dev --create-only` produces an empty body.
--
-- THE RULE is ISS-12552's copy rule (`packages/lib/attribution/transcript-copies.ts`,
-- `isSameSession` and `canonicalCopy`; `logicalSessionCopies` in
-- `apps/api/app/agent-sessions/service/attribution/session-allocation-copies.ts`):
-- records of one organization with the same owner (`artifacts.created_by_id`),
-- harness and external session id are copies of one session, and the copy on
-- the lowest compute target id is canonical. A record with no owner is its own
-- logical session. The column holds the canonical copy's `artifact_id` on
-- every other copy and NULL on the canonical copy and on ownerless records.
-- `apps/api/__tests__/integration/session-detail-canonical-copy-parity.integration.test.ts`
-- checks it against the TypeScript rule after every writer path.
--
-- ONE GROUP AT A TIME. `session_detail_refresh_copy_group` takes a
-- transaction-scoped advisory lock on a hash of the copy key, then recomputes
-- the whole group in one UPDATE that writes only rows whose value changes.
-- Under READ COMMITTED that UPDATE takes its snapshot after the lock is held,
-- and every writer inserts or rekeys its own row BEFORE it takes the lock, so
-- the last transaction to take a group's lock sees every committed copy: two
-- machines syncing one session at once converge. Locks are per key; a
-- statement touching several groups takes them in key order.
--
-- TRIGGERS.
--   * AFTER INSERT on `session_detail`, statement-level over the inserted rows.
--   * AFTER DELETE on `session_detail`, statement-level over the deleted rows.
--     The deleted owner is no longer readable when a cascade from `artifacts`
--     removed the row, so it refreshes every owned group of the surviving
--     records sharing a deleted row's (organization, harness, external id).
--     The foreign key's ON DELETE SET NULL has already cleared the copies of
--     a deleted canonical copy; the refresh names the new one.
--   * AFTER UPDATE OF the key columns on `session_detail`, row-level, only when
--     one of them changed: the old and the new group.
--   * AFTER UPDATE on `artifacts`, statement-level over transition tables (the
--     ISS-13034 shape), reacting only to `created_by_id` of a SESSION artifact,
--     a deleted user included (its ON DELETE SET NULL action). It refreshes the
--     old and the new owner's groups and clears the column on a record that
--     lost its owner.
-- The column is written only here, and no trigger on `session_detail` lists
-- it, so these writes fire no other row trigger and leave `updated_at` alone
-- (ISS-13426's allocation clock does not move).
--
-- ROLLBACK. The Sessions surfaces this change ships (PLN-2251 M2 to M6) read
-- the column, so it cannot be rolled back on its own: with the triggers gone a
-- new copy keeps a NULL column and reads as its own session, and an existing
-- value goes stale. Revert those readers first, then roll back
-- 20261103180500, which replaces two of these functions; a forward migration
-- then drops the four triggers and then the seven functions.
SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION session_detail_copy_group_lock_key(
  organization_id UUID,
  owner_id UUID,
  harness TEXT,
  external_session_id TEXT
)
RETURNS BIGINT
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT hashtextextended(
    jsonb_build_array(
      'session_detail_copy_group', organization_id, owner_id, harness,
      external_session_id
    )::text,
    0
  )
$$;

-- The group's values, without a lock: the caller holds the group's lock.
CREATE OR REPLACE FUNCTION session_detail_write_copy_group(
  p_organization_id UUID,
  p_owner_id UUID,
  p_harness TEXT,
  p_external_session_id TEXT
)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE "session_detail" AS sd
     SET "canonical_copy_id" = fresh."canonical_copy_id"
    FROM (
      SELECT g."artifact_id",
             NULLIF(
               first_value(g."artifact_id") OVER (ORDER BY g."compute_target_id"),
               g."artifact_id"
             ) AS "canonical_copy_id"
        FROM "session_detail" AS g
        JOIN "artifacts" AS a ON a."id" = g."artifact_id"
       WHERE g."organization_id" = p_organization_id
         AND g."external_session_id" = p_external_session_id
         AND g."harness" = p_harness
         AND a."created_by_id" = p_owner_id
    ) AS fresh
   WHERE sd."artifact_id" = fresh."artifact_id"
     AND sd."canonical_copy_id" IS DISTINCT FROM fresh."canonical_copy_id";
END;
$$;

CREATE OR REPLACE FUNCTION session_detail_refresh_copy_group(
  p_organization_id UUID,
  p_owner_id UUID,
  p_harness TEXT,
  p_external_session_id TEXT
)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
  IF p_owner_id IS NULL THEN
    RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(
    session_detail_copy_group_lock_key(
      p_organization_id, p_owner_id, p_harness, p_external_session_id
    )
  );
  PERFORM session_detail_write_copy_group(
    p_organization_id, p_owner_id, p_harness, p_external_session_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION session_detail_canonical_copy_after_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SET plan_cache_mode = force_custom_plan
AS $$
DECLARE
  k RECORD;
BEGIN
  FOR k IN
    SELECT DISTINCT i."organization_id", a."created_by_id", i."harness",
           i."external_session_id"
      FROM inserted_rows AS i
      JOIN "artifacts" AS a ON a."id" = i."artifact_id"
     WHERE a."created_by_id" IS NOT NULL
     ORDER BY 1, 2, 3, 4
  LOOP
    PERFORM session_detail_refresh_copy_group(
      k."organization_id", k."created_by_id", k."harness",
      k."external_session_id"
    );
  END LOOP;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION session_detail_canonical_copy_after_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SET plan_cache_mode = force_custom_plan
AS $$
DECLARE
  k RECORD;
BEGIN
  FOR k IN
    SELECT DISTINCT s."organization_id", a."created_by_id", s."harness",
           s."external_session_id"
      FROM (
        SELECT DISTINCT d."organization_id", d."harness", d."external_session_id"
          FROM deleted_rows AS d
      ) AS d
      JOIN "session_detail" AS s
        ON s."organization_id" = d."organization_id"
       AND s."harness" = d."harness"
       AND s."external_session_id" = d."external_session_id"
      JOIN "artifacts" AS a ON a."id" = s."artifact_id"
     WHERE a."created_by_id" IS NOT NULL
     ORDER BY 1, 2, 3, 4
  LOOP
    PERFORM session_detail_refresh_copy_group(
      k."organization_id", k."created_by_id", k."harness",
      k."external_session_id"
    );
  END LOOP;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION session_detail_canonical_copy_after_key_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  owner_id UUID;
  k RECORD;
BEGIN
  SELECT a."created_by_id" INTO owner_id
    FROM "artifacts" AS a
   WHERE a."id" = NEW."artifact_id";
  IF owner_id IS NULL THEN
    RETURN NULL;
  END IF;
  FOR k IN
    SELECT DISTINCT keys."organization_id", keys."harness",
           keys."external_session_id"
      FROM (
        VALUES
          (OLD."organization_id", OLD."harness", OLD."external_session_id"),
          (NEW."organization_id", NEW."harness", NEW."external_session_id")
      ) AS keys ("organization_id", "harness", "external_session_id")
     ORDER BY 1, 2, 3
  LOOP
    PERFORM session_detail_refresh_copy_group(
      k."organization_id", owner_id, k."harness", k."external_session_id"
    );
  END LOOP;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION session_detail_canonical_copy_after_artifact_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SET plan_cache_mode = force_custom_plan
AS $$
DECLARE
  k RECORD;
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM changed_rows AS after
      JOIN previous_rows AS before ON before."id" = after."id"
     WHERE after."type" = 'SESSION'::"ArtifactType"
       AND before."created_by_id" IS DISTINCT FROM after."created_by_id"
  ) THEN
    RETURN NULL;
  END IF;
  FOR k IN
    SELECT DISTINCT keys."organization_id", keys."owner_id", keys."harness",
           keys."external_session_id"
      FROM (
        SELECT sd."organization_id", owners."owner_id", sd."harness",
               sd."external_session_id"
          FROM changed_rows AS after
          JOIN previous_rows AS before ON before."id" = after."id"
          JOIN "session_detail" AS sd ON sd."artifact_id" = after."id"
          CROSS JOIN LATERAL (
            VALUES (before."created_by_id"), (after."created_by_id")
          ) AS owners ("owner_id")
         WHERE after."type" = 'SESSION'::"ArtifactType"
           AND before."created_by_id" IS DISTINCT FROM after."created_by_id"
      ) AS keys
     WHERE keys."owner_id" IS NOT NULL
     ORDER BY 1, 2, 3, 4
  LOOP
    PERFORM session_detail_refresh_copy_group(
      k."organization_id", k."owner_id", k."harness", k."external_session_id"
    );
  END LOOP;
  UPDATE "session_detail" AS sd
     SET "canonical_copy_id" = NULL
    FROM changed_rows AS after
    JOIN previous_rows AS before ON before."id" = after."id"
   WHERE sd."artifact_id" = after."id"
     AND after."type" = 'SESSION'::"ArtifactType"
     AND after."created_by_id" IS NULL
     AND before."created_by_id" IS NOT NULL
     AND sd."canonical_copy_id" IS NOT NULL;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER session_detail_canonical_copy_after_insert
AFTER INSERT ON "session_detail"
REFERENCING NEW TABLE AS inserted_rows
FOR EACH STATEMENT
EXECUTE FUNCTION session_detail_canonical_copy_after_insert();

CREATE OR REPLACE TRIGGER session_detail_canonical_copy_after_delete
AFTER DELETE ON "session_detail"
REFERENCING OLD TABLE AS deleted_rows
FOR EACH STATEMENT
EXECUTE FUNCTION session_detail_canonical_copy_after_delete();

CREATE OR REPLACE TRIGGER session_detail_canonical_copy_after_key_update
AFTER UPDATE OF "organization_id", "compute_target_id", "harness", "external_session_id"
ON "session_detail"
FOR EACH ROW
WHEN (
  (OLD."organization_id", OLD."compute_target_id", OLD."harness",
   OLD."external_session_id")
  IS DISTINCT FROM
  (NEW."organization_id", NEW."compute_target_id", NEW."harness",
   NEW."external_session_id")
)
EXECUTE FUNCTION session_detail_canonical_copy_after_key_update();

CREATE OR REPLACE TRIGGER artifacts_session_detail_canonical_copy_update
AFTER UPDATE ON "artifacts"
REFERENCING OLD TABLE AS previous_rows NEW TABLE AS changed_rows
FOR EACH STATEMENT
EXECUTE FUNCTION session_detail_canonical_copy_after_artifact_update();

RESET lock_timeout;
