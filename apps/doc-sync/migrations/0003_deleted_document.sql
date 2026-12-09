-- ISS-13641: the documents deleted within the last token lifetime, so every
-- doc-sync process refuses one, whichever process ran the delete, and a
-- restart does not forget it (PRD-825 §4.3 item 2). One row per document name
-- (`document_state.name`), at the latest time it was deleted on the database
-- clock. The service trims rows older than the token lifetime on every delete
-- (src/storage/document-state.ts).
CREATE TABLE deleted_document (
  name text PRIMARY KEY,
  deleted_at timestamptz NOT NULL DEFAULT now()
);

-- The trim's range scan.
CREATE INDEX deleted_document_deleted_at_idx ON deleted_document (deleted_at);
