-- ISS-13747 (whitlockk, #9798): refuse the deploy before
-- 20261112090327_iss13747_token_events_session_model_idx starts its build if a
-- stored token event has a `model` longer than that index can hold
-- uncompressed (2,668 UTF-8 bytes, `TOKEN_EVENT_MODEL_MAX_BYTES` in
-- packages/database/token-event-model-bytes.ts). The CONCURRENTLY build would
-- otherwise fail partway and leave an INVALID index behind.
--
-- In its own file, not at the top of the index's: a DO block beside
-- CREATE INDEX CONCURRENTLY runs the file as one transaction block, which
-- CONCURRENTLY refuses (SQLSTATE 25001, packages/database/AGENTS.md).

DO $$
DECLARE
  oversized bigint;
BEGIN
  SELECT count(*) INTO oversized
    FROM "agent_session_token_events"
   WHERE octet_length("model") > 2668;
  IF oversized > 0 THEN
    RAISE EXCEPTION 'ISS-13747: % agent_session_token_events rows have a model longer than 2668 bytes, which the (agent_session_id, model, event_created_at) index cannot hold', oversized;
  END IF;
END $$;
