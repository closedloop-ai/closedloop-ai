-- ISS-14312: re-owe a Claude Code telemetry delivery when the session's
-- joinable invocations change without new telemetry rows.
--
-- `claude_code_telemetry_attribution_input` holds, per session, a digest of the
-- invocations the transcript verdict reads, rewritten whenever the session's
-- invocation set is derived. The cursor's `delivered_attribution_digest` is the
-- digest the last delivered verdicts were computed from. A delivered cursor
-- whose digest differs from the session's current one owes that session one
-- re-send. Existing cursors read NULL, which owes nothing until the session is
-- next derived. No DATA_REVISION bump, no stored-row rebuild.
CREATE TABLE IF NOT EXISTS "claude_code_telemetry_attribution_input" (
    "session_id" TEXT NOT NULL PRIMARY KEY,
    "digest" TEXT NOT NULL
);

ALTER TABLE "claude_code_telemetry_sync_cursor" ADD COLUMN "delivered_attribution_digest" TEXT;
