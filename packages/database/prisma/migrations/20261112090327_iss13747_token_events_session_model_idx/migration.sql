-- ISS-13747: the allocation's model-list read (`readPriceSchedules` in
-- apps/api/.../attribution/session-allocation-sql.ts) took 58.6 to 60.7 s in
-- production on every cron run that reached the 2,273,350-event session: no
-- index held `model`, so `SELECT DISTINCT event.model` read every event of the
-- session. Perrin Upcott, 2026-11-11: "builds the index without locking the
-- table (CREATE INDEX CONCURRENTLY) and changes the read to use it". The read
-- now walks the session's distinct models on this index, and checks each
-- against the window's start (`event_created_at`), one descent each.
--
-- MEASURED locally (PostgreSQL 16.4, production's memory settings, cold), not
-- on prod: synthetic table of 3,186,125 events, shared buffers the read
-- touched, old query (as planned / forced to prod's plan) -> new query:
--   2,273,350 events, no window   146,724 / 110,058  ->  21
--   2,273,350 events, window      146,724 / 21,401   ->  34
--   50,000 events, no window      2,427              ->  21
--   400 events, no window         26                 ->  21
-- There the index is 182 MB and built in 4.2 to 6.3 s.
--
-- Alone in its file because CONCURRENTLY cannot run inside the transaction
-- Prisma wraps a multi-statement migration in, and without IF NOT EXISTS so a
-- retry fails over an INVALID index left by a cancelled build
-- (`scripts/lint/destructive-migrations/index-ddl.ts`). Registered in
-- PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS: non-unique and perf-only, so
-- it changes plan choice and never results.

-- CreateIndex
CREATE INDEX CONCURRENTLY "agent_session_token_events_agent_session_id_model_event_cre_idx"
  ON "agent_session_token_events" ("agent_session_id", "model", "event_created_at");
