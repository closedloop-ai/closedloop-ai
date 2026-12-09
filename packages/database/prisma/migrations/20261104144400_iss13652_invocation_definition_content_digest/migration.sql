-- ISS-13652: give each invocation row a digest of its `definition_content`, so
-- delta activation can compare that content without reading it.
--
-- `absorbIntoActiveGeneration` (apps/api/app/agent-sessions/service/
-- component-invocation-activation.ts) reads every row of a session's active
-- generation on each sync and compares every column with the incoming row.
-- `definition_content` holds a definition body of up to 96 KiB
-- (AGENT_COMPONENT_INVOCATION_DEFINITION_CONTENT_MAX_BYTES); the other columns
-- hold ids, names and paths. A body that large is stored out of line, so for
-- each row that carries one the read also fetches its TOAST chunks. It fetches
-- them while sending the rows, after the scan, so a Postgres 16 EXPLAIN
-- (ANALYZE, BUFFERS) does not count those reads; pg_stat_statements and
-- pg_statio do. The activation now selects this digest in place of the content.
--
-- A trigger owns the column, as `trg_aci_fold_component_key` owns
-- `component_key_normalized` (migration 20260820140000), for the same reasons:
-- every writer gets it, including raw SQL and the build still serving during
-- the deploy window, and `ADD COLUMN` holds ACCESS EXCLUSIVE until the trigger
-- exists, so no row is inserted in between without one. Ingest inserts the
-- content as a bound value, so the hash reads no TOAST. The digest is in the
-- `UPDATE OF` list so a statement that writes it directly is re-derived, and
-- `relinkActiveForComputeTarget`, which names neither column, does not fire it.
--
-- NULL content gets an empty digest, so a NULL digest means only "written
-- before this trigger": the activation reads and hashes the content of just
-- those rows. They are not backfilled. A backfill would read every row's TOAST
-- and write a new version of every row that carries content. That is the cache
-- churn this change exists to cut (ISS-13152 ruling 1).
--
-- ADDITIVE: one nullable column and one trigger. Nothing dropped or retyped,
-- and no existing value rewritten.

-- AlterTable
ALTER TABLE "agent_component_invocations" ADD COLUMN     "definition_content_digest" BYTEA;

CREATE OR REPLACE FUNCTION agent_component_invocations_digest_definition_content()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  NEW."definition_content_digest" := CASE
    WHEN NEW."definition_content" IS NULL THEN ''::bytea
    ELSE sha256(convert_to(NEW."definition_content", 'UTF8'))
  END;
  RETURN NEW;
END;
$fn$;

CREATE TRIGGER trg_aci_digest_definition_content
BEFORE INSERT OR UPDATE OF "definition_content", "definition_content_digest" ON "agent_component_invocations"
FOR EACH ROW
EXECUTE FUNCTION agent_component_invocations_digest_definition_content();
