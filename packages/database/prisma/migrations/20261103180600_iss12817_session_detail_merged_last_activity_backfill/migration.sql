-- ISS-12817: backfill `session_detail.merged_last_activity_at` for the groups
-- that already hold more than one copy. Hand-written: a pure data migration. A
-- group of one needs nothing: its column is already NULL, which readers take
-- as the row's own last activity.
--
-- The shape of 20261103180200: one scan finds the groups, and each is written
-- by `session_detail_write_copy_group` (as replaced in 20261103180500) under a
-- SESSION-scoped advisory lock on the key the triggers take, released after
-- the group's UPDATE so the backfill holds one advisory lock at a time. A
-- trigger that takes the key after the release computes the group from its
-- own snapshot and waits on this transaction's row locks before writing, so
-- its value is the one that stays. Re-running writes nothing: the UPDATE skips
-- rows already correct.
--
-- `updated_at` is not touched (no trigger on `session_detail` lists the
-- column), so no stored allocation goes stale (ISS-13426).
DO $$
DECLARE
  k RECORD;
  lock_key BIGINT;
BEGIN
  FOR k IN
    SELECT g."organization_id", a."created_by_id", g."harness",
           g."external_session_id"
      FROM "session_detail" AS g
      JOIN "artifacts" AS a ON a."id" = g."artifact_id"
     WHERE a."created_by_id" IS NOT NULL
     GROUP BY 1, 2, 3, 4
    HAVING count(*) > 1
     ORDER BY 1, 2, 3, 4
  LOOP
    lock_key := session_detail_copy_group_lock_key(
      k."organization_id", k."created_by_id", k."harness",
      k."external_session_id"
    );
    PERFORM pg_advisory_lock(lock_key);
    PERFORM session_detail_write_copy_group(
      k."organization_id", k."created_by_id", k."harness",
      k."external_session_id"
    );
    PERFORM pg_advisory_unlock(lock_key);
  END LOOP;
END;
$$;
