-- ISS-12817: the writers of `session_detail.merged_last_activity_at`
-- (20261103180400). Hand-written: Prisma cannot express a trigger.
--
-- THE VALUE. On the canonical copy of a group with more than one copy, the
-- latest `last_activity_at` of the group; NULL on every other row. A row that
-- has no owner is its own group, so it holds NULL.
--
-- WRITERS.
--   * `session_detail_write_copy_group` (20261103180100) is replaced: the one
--     UPDATE that writes a group's `canonical_copy_id` now writes this column
--     too. So every path that already refreshes a group keeps the column
--     right: a copy inserted, a copy deleted (the canonical one included: the
--     refresh names the next canonical copy and moves the value to it), a key
--     changed, an owner changed.
--   * `session_detail_canonical_copy_after_artifact_update` is replaced: a
--     record that loses its owner leaves its group, so the column is cleared
--     with `canonical_copy_id`.
--   * NEW `session_detail_merged_last_activity_after_copy_update`: a copy's
--     `last_activity_at` changed, so its group is refreshed under the group's
--     advisory lock, the 20261103180100 protocol.
--   * NEW `session_detail_merged_last_activity_before_update`: the canonical
--     copy's own `last_activity_at` changed, so the row's new value is set in
--     the same tuple from its copies' values, without the group lock. Taking
--     the lock here would invert the order the copy path takes (group lock,
--     then the canonical row's tuple lock), and the canonical row's writer
--     already holds that tuple lock, so two machines syncing one session at
--     once would deadlock.
--
-- WHY THE TWO PATHS CONVERGE. The group UPDATE computes the canonical row's
-- value as GREATEST(`sd.last_activity_at`, latest copy). `sd` is the UPDATE's
-- target, so under READ COMMITTED a concurrent change to the canonical row
-- that commits first is re-read before the value is computed (EvalPlanQual),
-- and the copies' values come from a snapshot taken after the group lock is
-- held. A canonical-row update that commits second waits on the group
-- UPDATE's tuple lock and its BEFORE trigger then reads the committed copies.
-- Either order ends at the latest value.
--
-- No trigger on `session_detail` lists `merged_last_activity_at`, so these
-- writes fire no other row trigger and leave `updated_at` alone (ISS-13426).
--
-- ROLLBACK. The Sessions list, summary and session detail read the column
-- through `COALESCE(merged_last_activity_at, last_activity_at)`, so dropping
-- the two new triggers alone leaves a stale value that still wins. Revert those
-- readers first; a forward migration then drops the two triggers and their
-- functions and restores the 20261103180100 bodies of
-- `session_detail_write_copy_group` and
-- `session_detail_canonical_copy_after_artifact_update`, then drops the column.
SET lock_timeout = '5s';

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
  WITH ranked AS (
    SELECT g."artifact_id",
           g."last_activity_at",
           row_number() OVER (ORDER BY g."compute_target_id") AS rank,
           first_value(g."artifact_id") OVER (ORDER BY g."compute_target_id")
             AS canonical_id,
           count(*) OVER () AS copy_count
      FROM "session_detail" AS g
      JOIN "artifacts" AS a ON a."id" = g."artifact_id"
     WHERE g."organization_id" = p_organization_id
       AND g."external_session_id" = p_external_session_id
       AND g."harness" = p_harness
       AND a."created_by_id" = p_owner_id
  ),
  copies AS (
    SELECT max(r."last_activity_at") AS latest
      FROM ranked AS r
     WHERE r.rank > 1
  )
  UPDATE "session_detail" AS sd
     SET "canonical_copy_id" = NULLIF(r.canonical_id, r."artifact_id"),
         "merged_last_activity_at" = CASE
           WHEN r.rank = 1 AND r.copy_count > 1
             THEN GREATEST(sd."last_activity_at", c.latest)
         END
    FROM ranked AS r
   CROSS JOIN copies AS c
   WHERE sd."artifact_id" = r."artifact_id"
     AND (sd."canonical_copy_id", sd."merged_last_activity_at")
         IS DISTINCT FROM (
           NULLIF(r.canonical_id, r."artifact_id"),
           CASE
             WHEN r.rank = 1 AND r.copy_count > 1
               THEN GREATEST(sd."last_activity_at", c.latest)
           END
         );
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
     SET "canonical_copy_id" = NULL,
         "merged_last_activity_at" = NULL
    FROM changed_rows AS after
    JOIN previous_rows AS before ON before."id" = after."id"
   WHERE sd."artifact_id" = after."id"
     AND after."type" = 'SESSION'::"ArtifactType"
     AND after."created_by_id" IS NULL
     AND before."created_by_id" IS NOT NULL
     AND (sd."canonical_copy_id" IS NOT NULL
          OR sd."merged_last_activity_at" IS NOT NULL);
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION session_detail_merged_last_activity_after_copy_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  owner_id UUID;
BEGIN
  SELECT a."created_by_id" INTO owner_id
    FROM "artifacts" AS a
   WHERE a."id" = NEW."artifact_id";
  PERFORM session_detail_refresh_copy_group(
    NEW."organization_id", owner_id, NEW."harness", NEW."external_session_id"
  );
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION session_detail_merged_last_activity_before_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW."merged_last_activity_at" := GREATEST(
    NEW."last_activity_at",
    (
      SELECT max(copy."last_activity_at")
        FROM "session_detail" AS copy
       WHERE copy."canonical_copy_id" = NEW."artifact_id"
    )
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER session_detail_merged_last_activity_after_copy_update
AFTER UPDATE OF "last_activity_at" ON "session_detail"
FOR EACH ROW
WHEN (
  NEW."canonical_copy_id" IS NOT NULL
  AND OLD."last_activity_at" IS DISTINCT FROM NEW."last_activity_at"
)
EXECUTE FUNCTION session_detail_merged_last_activity_after_copy_update();

-- A canonical row with no value is either alone in its group, which needs
-- none, or not yet backfilled, which 20261103180600 writes.
CREATE OR REPLACE TRIGGER session_detail_merged_last_activity_before_update
BEFORE UPDATE OF "last_activity_at" ON "session_detail"
FOR EACH ROW
WHEN (
  NEW."canonical_copy_id" IS NULL
  AND NEW."merged_last_activity_at" IS NOT NULL
  AND OLD."last_activity_at" IS DISTINCT FROM NEW."last_activity_at"
)
EXECUTE FUNCTION session_detail_merged_last_activity_before_update();

RESET lock_timeout;
