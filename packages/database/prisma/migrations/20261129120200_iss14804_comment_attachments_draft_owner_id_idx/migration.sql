-- ISS-14804: serves the SET NULL from `users` through
-- `comment_attachments_draft_owner_id_fkey`.
-- CONCURRENTLY, so this file is ONE bare statement: do not add BEGIN/COMMIT or
-- a `DO` block. NO `IF NOT EXISTS`, per scripts/lint/destructive-migrations/
-- index-ddl.ts: a retry over an INVALID remnant must fail closed (42P07).
-- CreateIndex
CREATE INDEX CONCURRENTLY "comment_attachments_draft_owner_id_idx" ON "comment_attachments"("draft_owner_id");
