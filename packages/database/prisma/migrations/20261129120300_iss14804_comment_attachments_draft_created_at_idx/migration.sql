-- ISS-14804: the hourly draft sweep (`/cron/sweep-comment-attachment-drafts`)
-- reads unbound rows by `created_at`, oldest first. Partial on
-- `comment_id IS NULL`, so it holds only drafts.
-- CONCURRENTLY, so this file is ONE bare statement: do not add BEGIN/COMMIT or
-- a `DO` block. NO `IF NOT EXISTS`, per scripts/lint/destructive-migrations/
-- index-ddl.ts: a retry over an INVALID remnant must fail closed (42P07).
-- CreateIndex
CREATE INDEX CONCURRENTLY "comment_attachments_draft_created_at_idx" ON "comment_attachments"("created_at") WHERE "comment_id" IS NULL;
