-- ISS-12779: the Branch analytics refresh pass and its upsert ask, per session,
-- "does this session hold a malformed event?" (`branchSessionTokenEventMalformedSql`).
-- No index answered it, so for a session with none, each probe read the
-- session's whole history to prove a negative. On example-prod-db 2026-11-02
-- that was the 3,266,405 events of the largest organization's 29 synced
-- sessions per visit, once in the refresh selection and once in the upsert.
-- An index over the malformed rows alone answers it without the history.
--
-- The predicate is the planner's normalized form of that helper's text; the
-- two must stay identical or the planner cannot prove the index applies.
--
-- CONCURRENTLY, so this file is ONE bare statement: do not add BEGIN/COMMIT or a
-- `DO` block. NO `IF NOT EXISTS`, per scripts/lint/destructive-migrations/
-- index-ddl.ts: a retry over an INVALID remnant must fail closed (42P07).
-- Registered in PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS: non-unique and
-- perf-only, so it changes plan choice and never results.

-- CreateIndex
CREATE INDEX CONCURRENTLY "agent_session_token_events_malformed_idx" ON "agent_session_token_events"("agent_session_id") WHERE ((input_tokens < 0) OR (output_tokens < 0) OR (cache_read_tokens < 0) OR (cache_write_tokens < 0) OR ((estimated_cost IS NOT NULL) AND (estimated_cost < (0)::numeric)));
