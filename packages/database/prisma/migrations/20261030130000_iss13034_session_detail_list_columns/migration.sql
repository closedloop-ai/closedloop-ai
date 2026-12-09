-- ISS-13034 (PLN-2230 T-5.1): stored Sessions-list columns on `session_detail`.
-- Expand-only: no read uses them yet. Phase 6 (T-6.1) is the first reader.
--
--   organization_id    the session artifact's `organization_id`. NOT NULL once
--                      20261030130300 runs.
--   owner_sort_key     the SQL mirror of `resolveOwnerSortKey`
--                      (apps/api/app/agent-sessions/service/session-display-sort.ts).
--   record_updated_at  the SQL mirror of `resolveRecordUpdatedAt` (same file):
--                      the later of `session_detail.updated_at` and
--                      `artifacts.updated_at`.
--   duration_end_at    `session_ended_at` when the session is not running, NULL
--                      while it runs.
--
-- FOUR MIGRATIONS, IN THIS ORDER, because of how `prisma migrate deploy` runs
-- a file. Measured on Prisma 7.10 against Postgres 16.15:
--   * a file without dollar-quoting commits each statement on its own (a
--     `CREATE TABLE` survived a later failing `SELECT 1/0` in the same file);
--   * a file with a dollar-quoted body runs as one transaction (the same
--     `CREATE TABLE` was rolled back).
-- So each step that needs a strong table lock sits in a file where that lock is
-- released at once, and the long step holds only row locks:
--   20261030130000  this file: add the columns and the foreign key, NOT VALID.
--                   Each ALTER holds ACCESS EXCLUSIVE for its catalog change
--                   only.
--   20261030130100  the functions and triggers that keep the columns current
--                   (one short transaction).
--   20261030130200  the backfill (one transaction, row locks only).
--   20261030130300  VALIDATE the foreign key, then NOT NULL on organization_id.
-- Every statement in all four is safe to re-run, so a retry after a partial
-- apply converges.
--
-- Between this file and the next, a writer that does not name the new columns
-- (the bundle still serving while production migrates) leaves them NULL. The
-- triggers fill such rows from 20261030130100 on, and the backfill covers the
-- rest.
--
-- Prisma generates these columns and the foreign key with an immediate
-- NOT NULL. That cannot land before the backfill, so this file is hand-written.
--
-- `SET lock_timeout` keeps an ALTER from queueing behind a long transaction
-- and blocking every session write behind it; a timeout fails the deploy, and
-- the retry converges. It is reset at the end so it does not reach the backfill.
SET lock_timeout = '5s';

ALTER TABLE "session_detail"
  ADD COLUMN IF NOT EXISTS "organization_id" UUID,
  ADD COLUMN IF NOT EXISTS "owner_sort_key" TEXT,
  ADD COLUMN IF NOT EXISTS "record_updated_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "duration_end_at" TIMESTAMP(3);

ALTER TABLE "session_detail" DROP CONSTRAINT IF EXISTS "session_detail_organization_id_fkey";

ALTER TABLE "session_detail" ADD CONSTRAINT "session_detail_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;

RESET lock_timeout;
