-- ISS-13034 (PLN-2230 T-5.1): backfill the stored Sessions-list columns that
-- 20261030130000 added, for every row no trigger from 20261030130100 has
-- written yet. Hand-written: a pure data migration, so Prisma has nothing to
-- generate. Runs as one transaction (the DO body is dollar-quoted) holding
-- ROW EXCLUSIVE plus the locks of the rows it rewrites.
--
-- THE POPULATION is `organization_id IS NULL`. Every trigger path that
-- writes a row without an organization sets all four columns, so a row any
-- writer has touched since 20261030130100 has left it. The values are the same expressions the triggers use, through the same
-- two functions.
--
-- ONE STATEMENT, the ISS-8517 / ISS-12251 shape: a MATERIALIZED candidate CTE
-- capped at `max_inline_rows + 1` feeds the UPDATE, so one snapshot covers both
-- and the cap bounds the rows locked. The UPDATE restates
-- `organization_id IS NULL`, so under READ COMMITTED a row a concurrent writer
-- has just filled is skipped rather than overwritten with older values, and a
-- re-run writes nothing. `updated_at` is not touched, so no session moves in an
-- Updated-sorted list.
--
-- `apps/api/__tests__/integration/session-detail-list-columns-parity.integration.test.ts`
-- runs this file over cleared rows and checks the result against the
-- TypeScript derivations.
--
-- POPULATION. Not measured on production: this lane has no production
-- access. ISS-8517 measured 29,345 `session_detail` rows on 2026-09-03. Read
-- the count before deploying; a fired ceiling fails the deploy for everyone:
--
--   SELECT count(*) FROM "session_detail" WHERE "organization_id" IS NULL;
--
-- MEASURED on PostgreSQL 16.15 in Docker on a laptop, 1,000,000 sessions over
-- 200 organizations, columns freshly added to existing rows and the
-- 20261030130400 index not yet built (the deploy order): with the shipped
-- ceiling the statement refused after 31.1 s (250,001 rows written, then
-- rolled back); with the ceiling raised to 2,000,000 it filled 1,000,000 rows
-- in 142.5 s, about 7,000 rows/s. The 250,000-row ceiling is therefore about
-- 36 s of row locks at that rate.
--
-- BLOCKING. A session write that updates a row this statement is rewriting
-- waits for it to commit. Reads are not blocked.
--
-- RECOVERY, if the ceiling fires: run
-- `prisma migrate resolve --rolled-back 20261030130200_iss13034_session_detail_list_columns_backfill`,
-- then the drain below in psql autocommit until it reports UPDATE 0, then
-- re-run the deploy. The columns and triggers are already in place, so the
-- drained rows stay current.
--
--   WITH c AS (
--     SELECT sd."artifact_id"
--       FROM "session_detail" AS sd
--      WHERE sd."organization_id" IS NULL
--      LIMIT 10000
--   )
--   UPDATE "session_detail" AS sd
--      SET "organization_id" = a."organization_id",
--          "owner_sort_key" = session_detail_owner_sort_key(u."first_name", u."last_name", u."email"),
--          "record_updated_at" = GREATEST(sd."updated_at", a."updated_at"),
--          "duration_end_at" = session_detail_duration_end_at(a."status", sd."session_ended_at")
--     FROM c
--     JOIN "artifacts" AS a ON a."id" = c."artifact_id"
--     LEFT JOIN "users" AS u ON u."id" = a."assignee_id"
--    WHERE sd."artifact_id" = c."artifact_id"
--      AND sd."organization_id" IS NULL;
--
-- IRREVERSIBLE only in that the four columns were NULL before; nothing else is
-- written.
DO $iss13034$
DECLARE
  max_inline_rows CONSTANT bigint := 250000;
  selected bigint;
  written bigint;
BEGIN
  WITH candidates AS MATERIALIZED (
    SELECT sd."artifact_id",
           a."organization_id",
           session_detail_owner_sort_key(
             u."first_name", u."last_name", u."email"
           ) AS "owner_sort_key",
           GREATEST(sd."updated_at", a."updated_at") AS "record_updated_at",
           session_detail_duration_end_at(
             a."status", sd."session_ended_at"
           ) AS "duration_end_at"
      FROM "session_detail" AS sd
      JOIN "artifacts" AS a ON a."id" = sd."artifact_id"
      LEFT JOIN "users" AS u ON u."id" = a."assignee_id"
     WHERE sd."organization_id" IS NULL
     LIMIT max_inline_rows + 1
  ), filled AS (
    UPDATE "session_detail" AS sd
       SET "organization_id" = c."organization_id",
           "owner_sort_key" = c."owner_sort_key",
           "record_updated_at" = c."record_updated_at",
           "duration_end_at" = c."duration_end_at"
      FROM candidates AS c
     WHERE sd."artifact_id" = c."artifact_id"
       AND sd."organization_id" IS NULL
    RETURNING sd."artifact_id"
  )
  SELECT (SELECT count(*) FROM candidates), (SELECT count(*) FROM filled)
    INTO selected, written;

  IF selected > max_inline_rows THEN
    RAISE EXCEPTION
      'ISS-13034 session_detail list columns: more than % session_detail rows still need organization_id and the list columns; refusing to rewrite them in one transaction. Recover: run `prisma migrate resolve --rolled-back 20261030130200_iss13034_session_detail_list_columns_backfill`, then the drain in that migration''s header until it reports UPDATE 0, then re-run the deploy.',
      max_inline_rows
      USING HINT =
        'Nothing this migration wrote was committed. The columns and triggers from the two migrations before it are in place and keep drained rows current. The three recovery steps are in the message above; the drain SQL is in the migration header.';
  END IF;

  RAISE NOTICE 'ISS-13034: backfilled % of % selected session_detail rows.',
    written, selected;
END
$iss13034$;
