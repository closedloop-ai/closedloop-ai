-- ISS-13470: re-land of 20261102180000_iss13470_doc_sync_delete_document_trigger,
-- which merged backdated (before 20261102185235). CREATE OR REPLACE keeps it a
-- no-op on any database that already applied the original.
--
-- ISS-13470 (PLN-2245 T-3.2): every delete of a DOCUMENT artifact records a
-- DELETE_DOCUMENT doc-sync outbox request, whatever path deleted the row:
-- the single and batch deletes, a merge's secondary, and a project delete's
-- `artifacts.project_id` ON DELETE CASCADE, which calls no application code.
-- The trigger fires inside the transaction that deleted the row, so the
-- request commits or rolls back with the delete. The API's delete drain
-- (`apps/api/app/doc-sync/internal/delete-document-drain.ts`) sends the
-- doc-sync delete only while no DOCUMENT artifact holds that (organization,
-- slug).
--
-- HAND-WRITTEN: Prisma cannot express a trigger. The row keeps
-- `doc_sync_requests_kind_columns_check`: artifact_id NULL (so the artifact
-- FK neither rejects it nor cascades it away with the deleted row), the slug,
-- and subject_key `<organization id>:<slug>`. A repeat for the same subject
-- comes due now and moves the claim generation on, so a drain holding the
-- earlier request cannot settle this one away. The id is a UUID v7, as
-- every raw insert into this table writes (Postgres 16 has no uuidv7()), and
-- timestamps are UTC wall time, as Prisma writes TIMESTAMP(3).

-- ISS-13470 delete-document trigger begin
CREATE OR REPLACE FUNCTION "iss13470_record_doc_sync_document_delete"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  recorded_at timestamp(3) := now() AT TIME ZONE 'UTC';
BEGIN
  INSERT INTO "doc_sync_requests" (
    "id", "organization_id", "kind", "subject_key", "slug",
    "next_attempt_at", "created_at", "updated_at"
  )
  VALUES (
    encode(
      set_bit(
        set_bit(
          overlay(
            uuid_send(gen_random_uuid())
            PLACING substring(
              int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint)
              FROM 3
            )
            FROM 1 FOR 6
          ),
          52, 1
        ),
        53, 1
      ),
      'hex'
    )::uuid,
    OLD."organization_id",
    'DELETE_DOCUMENT',
    OLD."organization_id"::text || ':' || OLD."slug",
    OLD."slug",
    recorded_at,
    recorded_at,
    recorded_at
  )
  ON CONFLICT ("kind", "subject_key") DO UPDATE SET
    "next_attempt_at" = LEAST("doc_sync_requests"."next_attempt_at", EXCLUDED."next_attempt_at"),
    "claimed_at" = NULL,
    "claim_generation" = "doc_sync_requests"."claim_generation" + 1,
    "updated_at" = EXCLUDED."updated_at";
  RETURN NULL;
END $$;

CREATE OR REPLACE TRIGGER "artifacts_iss13470_record_doc_sync_document_delete"
AFTER DELETE ON "artifacts"
FOR EACH ROW
WHEN (OLD."type" = 'DOCUMENT' AND OLD."slug" IS NOT NULL)
EXECUTE FUNCTION "iss13470_record_doc_sync_document_delete"();
-- ISS-13470 delete-document trigger end
