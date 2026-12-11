-- ISS-13034 (PLN-2230 T-5.1): `session_detail.organization_id` becomes NOT
-- NULL, after 20261030130200 backfilled it, and its foreign key is validated.
--
-- No dollar-quoting, so `prisma migrate deploy` commits each statement on its
-- own (measured on Prisma 7.10; see 20261030130000). That is what keeps the
-- locks short, the ISS-11212 shape (migration 20261006120100):
--   * VALIDATE CONSTRAINT scans under SHARE UPDATE EXCLUSIVE while writes
--     continue, for the foreign key and for the NOT VALID CHECK;
--   * ADD CONSTRAINT ... NOT VALID and SET NOT NULL take ACCESS EXCLUSIVE for
--     a catalog change only: SET NOT NULL proves the column from the validated
--     CHECK instead of scanning again;
--   * the CHECK is then dropped, so the schema matches schema.prisma.
-- Every statement is safe to re-run.
--
-- A row inserted since the backfill carries an organization: the insert
-- trigger from 20261030130100 fills one when the writer leaves it out. If a
-- NULL is still found, VALIDATE fails the deploy naming the CHECK; re-running
-- 20261030130200's drain and the deploy converges.
--
-- Prisma's generated `SET NOT NULL` is the `-- AlterTable` statement below.
SET lock_timeout = '5s';

ALTER TABLE "session_detail" VALIDATE CONSTRAINT "session_detail_organization_id_fkey";

ALTER TABLE "session_detail" DROP CONSTRAINT IF EXISTS "session_detail_organization_id_not_null";

ALTER TABLE "session_detail" ADD CONSTRAINT "session_detail_organization_id_not_null" CHECK ("organization_id" IS NOT NULL) NOT VALID;

ALTER TABLE "session_detail" VALIDATE CONSTRAINT "session_detail_organization_id_not_null";

-- AlterTable
ALTER TABLE "session_detail" ALTER COLUMN "organization_id" SET NOT NULL;

ALTER TABLE "session_detail" DROP CONSTRAINT IF EXISTS "session_detail_organization_id_not_null";

RESET lock_timeout;
