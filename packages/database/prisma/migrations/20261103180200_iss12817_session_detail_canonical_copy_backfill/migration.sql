-- ISS-12817 (PLN-2251 M1): backfill `session_detail.canonical_copy_id` for the
-- groups that already hold more than one copy. Hand-written: a pure data
-- migration. A group of one needs nothing: its record is canonical and the
-- column is already NULL.
--
-- ONE SCAN of `session_detail` finds the groups; each is then written by
-- `session_detail_write_copy_group` (20261103180100) under the same advisory
-- key the triggers take. The lock is SESSION-scoped and released right after
-- the group's UPDATE, so the backfill holds one advisory lock at a time
-- rather than one per group until commit, which a large tenant would turn into
-- a lock-table exhaustion. A trigger that takes the key after the release
-- computes the group from its own snapshot and waits on this transaction's row
-- locks before writing, so its value, not an older one from here, is what
-- stays. Re-running writes nothing: the UPDATE skips rows already correct.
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
