-- ISS-13954: source deletion scrubs copied text by organization and comment.
-- Includes read/archived notifications. On 120k rows, the exact UPDATE scans
-- 120k rows / 5340 buffers before this index, versus 20 rows / 23 buffers after.
-- Prisma generated the index; CONCURRENTLY is added because PSL cannot express
-- build mode. Keep this existing-table build as the sole statement.
-- CreateIndex
CREATE INDEX CONCURRENTLY "notifications_org_comment_idx" ON "notifications"("organization_id", "comment_id");
