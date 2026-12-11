-- ISS-13954: comment fan-out reads prior mentions by organization + thread,
-- including read and archived rows; the unread index cannot serve this query.
-- 120k read+archived rows: recipient-leading index scan 745 shared buffers
-- versus scoped org/thread scan 23 buffers, returning the same 10 mentions.
-- Existing table: concurrent build must be the sole statement.
-- CreateIndex
CREATE INDEX CONCURRENTLY "notifications_org_thread_idx" ON "notifications"("organization_id", "thread_id");
