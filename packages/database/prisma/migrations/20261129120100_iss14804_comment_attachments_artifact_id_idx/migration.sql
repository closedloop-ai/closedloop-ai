-- ISS-14804: serves the cascade from `artifacts` through
-- `comment_attachments_artifact_id_fkey`, which deletes an artifact's drafts.
-- CONCURRENTLY, so this file is ONE bare statement: do not add BEGIN/COMMIT or
-- a `DO` block. NO `IF NOT EXISTS`, per scripts/lint/destructive-migrations/
-- index-ddl.ts: a retry over an INVALID remnant must fail closed (42P07).
-- CreateIndex
CREATE INDEX CONCURRENTLY "comment_attachments_artifact_id_idx" ON "comment_attachments"("artifact_id");
