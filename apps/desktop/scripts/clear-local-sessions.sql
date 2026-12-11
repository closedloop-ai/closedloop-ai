
BEGIN TRANSACTION;

DELETE FROM events;
DELETE FROM token_events;
DELETE FROM session_activity_segments;
DELETE FROM session_turn_bucket;
DELETE FROM token_usage;
DELETE FROM codex_trace_span;
DELETE FROM claude_code_cost_event;
DELETE FROM claude_code_permission_event;
DELETE FROM claude_code_api_request;
DELETE FROM claude_code_error_event;
DELETE FROM claude_code_permission_mode_change;
DELETE FROM claude_code_mcp_server_connection;
DELETE FROM claude_code_auth_event;
DELETE FROM claude_code_plugin_event;
DELETE FROM claude_code_lines_of_code;
DELETE FROM claude_code_session_start;
DELETE FROM claude_code_tool_result;
DELETE FROM claude_code_active_time;
DELETE FROM session_artifact_links;
DELETE FROM artifact_link_backfill_seen;
DELETE FROM activity_segment_backfill_seen;
DELETE FROM pull_requests;
DELETE FROM session_analytics;
DELETE FROM agent_component_session_usage;
DELETE FROM agents;
DELETE FROM agent_session_sync_outbox;
DELETE FROM sessions;

DELETE FROM sync_state;
DELETE FROM transcript_sync_state;

COMMIT;
