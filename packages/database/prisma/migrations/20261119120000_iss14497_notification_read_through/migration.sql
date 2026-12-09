-- ISS-14497: which replies of a notification's thread the recipient has seen.
-- A new comment resets `read_at` to NULL, so nothing recorded the activity the
-- recipient had already read. `read_through_at` keeps the notification's
-- `last_activity_at` as of the last time it was marked read; a reply created
-- after it is new. Nullable with no default.
--
-- Rows already read at deploy time have `read_at` set and no baseline, so the
-- first reply after deploy would show a new-reply dot on every comment in the
-- thread. They are backfilled below (hand-written data step, which Prisma
-- cannot express); an unread row has read nothing, so it keeps NULL.

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "read_through_at" TIMESTAMP(3);

-- DataMigration
UPDATE "notifications" SET "read_through_at" = "last_activity_at" WHERE "read_at" IS NOT NULL AND "read_through_at" IS NULL;
