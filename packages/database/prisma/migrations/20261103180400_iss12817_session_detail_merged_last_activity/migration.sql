-- ISS-12817: `session_detail.merged_last_activity_at`, a logical session's
-- last activity across its copies. Ruling (Marisol Ashgrove, 2026-11-03): a
-- merged row's last activity, for the Sessions list's date window and
-- last-activity sort and wherever the row shows it, is the LATEST across its
-- copies, not the canonical copy's, and it is a trigger-maintained column
-- rather than a copy-aware read predicate, which would defeat the list's
-- index.
--
-- The canonical copy of a group with more than one copy holds the latest
-- `last_activity_at` of the group; every other row holds NULL, and readers
-- take `COALESCE(merged_last_activity_at, last_activity_at)`, so a session
-- with no copies, and a group the backfill (20261103180600) has not reached
-- yet, reads its own value as before. The triggers that write it are
-- 20261103180500; the indexes are built CONCURRENTLY on their own in
-- 20261103180450 and 20261103180460.
--
-- A nullable column with no default is a catalog-only change. `SET
-- lock_timeout` keeps the ALTER from queueing behind a long transaction and
-- blocking every session write behind it; the retry converges.
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "session_detail" ADD COLUMN IF NOT EXISTS "merged_last_activity_at" TIMESTAMP(3);

RESET lock_timeout;
