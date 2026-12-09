-- ISS-14348: a session wrote a definition file whole, in a full-content Write
-- whose content hashes to `definition_hash`. A new, empty table: no backfill,
-- and its indexes build on no rows.
CREATE TABLE "session_definition_writes" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "definition_hash" TEXT NOT NULL,
    "written_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "session_definition_writes_pkey" PRIMARY KEY ("id")
);

-- index-lock-ok(session_definition_writes): table is created empty in this same migration so its two indexes build against zero rows with no concurrent writer; the (session_id, definition_hash) unique is the ingest createMany skipDuplicates conflict target and must exist before the first write, the (organization_id, definition_hash) index serves the authors read, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE UNIQUE INDEX IF NOT EXISTS "session_definition_writes_session_id_definition_hash_key" ON "session_definition_writes"("session_id", "definition_hash");

-- index-lock-ok(session_definition_writes): table is created empty in this same migration so its two indexes build against zero rows with no concurrent writer; the (session_id, definition_hash) unique is the ingest createMany skipDuplicates conflict target and must exist before the first write, the (organization_id, definition_hash) index serves the authors read, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE INDEX IF NOT EXISTS "session_definition_writes_organization_id_definition_hash_idx" ON "session_definition_writes"("organization_id", "definition_hash");

ALTER TABLE "session_definition_writes" ADD CONSTRAINT "session_definition_writes_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "session_detail"("artifact_id") ON DELETE CASCADE ON UPDATE CASCADE;
