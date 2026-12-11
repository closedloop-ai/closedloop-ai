-- ISS-14302: the telemetry sync protocol each Claude Code telemetry watermark
-- was delivered under. Rows written before this migration read 0, so every
-- session the lane already delivered at protocol 2 is owed one re-send that
-- carries the protocol-3 plugin identities and transcript verdicts. Scoped to
-- this lane's cursor, and a cursor the lane passed (last_error set) is exempt
-- in the candidate query: no DATA_REVISION bump, no stored-row rebuild (operator
-- ruling on PR #9934, 2026-11-16).
ALTER TABLE "claude_code_telemetry_sync_cursor" ADD COLUMN "delivered_protocol_version" INTEGER NOT NULL DEFAULT 0;
