-- ISS-14053 (Perrin Upcott, 2026-11-12: "Match by version; earlier owns",
-- then "A: add an index"): allocation pairs a fork's token event with an
-- earlier session's event when the two hold versions of one record, the check
-- `storedIsAVersionOfIncomingSql` in
-- apps/api/app/agent-sessions/service/token-event-source-identity.ts makes.
-- Versions share a first source record id, but a grown row's whole identity
-- differs from its fork copy's, so ISS-12552's hash index on the whole
-- `source_identity` cannot find one from the other. This index holds the first
-- id, the expression that check compares.
--
-- MEASURED locally (PostgreSQL 16, #9807), not on prod: one fork lookup on a
-- synthetic table of 300,000 events, shared buffers touched and time:
--   exact identity only (before ISS-14053)    2      0.02 ms  (misses versions)
--   exact or version, without this index      1,736  3.96 ms
--   exact or version, with this index         4      0.15 ms
-- Without it the version arm reads the whole (agent_session_id,
-- event_created_at) index, so its cost grows with the table.
--
-- Hash, as ISS-12552's is: an id can be 2,048 UTF-16 code units
-- (TOKEN_SOURCE_IDENTITY_MAX_IDENTIFIER_LENGTH), up to about 6 KB of UTF-8,
-- past a btree entry's 2,704-byte maximum (packages/database/
-- token-event-model-bytes.ts), while a hash entry is a fixed-size code, so no
-- stored row can fail the build. ISS-13933 measured a first-id expression index at
-- 453 MB, built CONCURRENTLY in 30.1 s, on a copy of production's 17,996,871
-- events (#9753); that record does not name its access method or predicate.
--
-- Alone in its file because CONCURRENTLY cannot run inside the transaction
-- Prisma wraps a multi-statement migration in, and without IF NOT EXISTS so a
-- retry fails over an INVALID index left by a cancelled build
-- (`scripts/lint/destructive-migrations/index-ddl.ts`). Registered in
-- PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS: non-unique and perf-only, so
-- it changes plan choice and never results. PSL cannot declare an expression
-- key, so `psl-inexpressible-partial-indexes.integration.test.ts` guards it.

-- CreateIndex
CREATE INDEX CONCURRENTLY "agent_session_token_events_first_source_record_id_idx"
  ON "agent_session_token_events" USING HASH (((source_identity -> 'sourceRecordIds') ->> 0))
  WHERE (source_identity ->> 'availability') = 'available';
