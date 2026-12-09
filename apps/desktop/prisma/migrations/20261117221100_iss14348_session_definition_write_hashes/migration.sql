-- ISS-14348: the definition hashes a session's full-content Writes produced
-- (a JSON array of `{ hash, writtenAt? }` objects). NULL means the session wrote no definition
-- file whole, or has not been walked since this column arrived.
ALTER TABLE sessions ADD COLUMN definition_write_hashes TEXT;

-- ISS-14348 (operator ruling, Marisol Ashgrove, 2026-11-17): every session stored
-- before this column is owed ONE re-walk of its transcript to fill it, once per
-- device, without a DATA_REVISION bump (ISS-14278). Seeded here, so a fresh
-- install owes nothing. The backfill deletes each row as it walks the session.
CREATE TABLE IF NOT EXISTS "definition_write_backfill_owed" (
    "session_id" TEXT NOT NULL PRIMARY KEY,
    CONSTRAINT "definition_write_backfill_owed_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "sessions" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

INSERT INTO "definition_write_backfill_owed" ("session_id")
SELECT "id" FROM "sessions";
