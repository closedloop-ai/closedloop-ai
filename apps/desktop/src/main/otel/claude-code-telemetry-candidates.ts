import { effectiveDataRevision } from "../collectors/engine/effective-data-revision.js";
import type { DesktopPrismaReadClient } from "../database/prisma-client.js";
import { CANONICAL_UTC_TIMESTAMP_GLOB_SQL } from "../database/session-timestamp-form.js";

export type ClaudeCodeTelemetryCandidate = {
  sessionId: string;
  latestObservedAt: string;
};

type CandidateRow = {
  session_id: string;
  latest_observed_at: string | null;
};

export const CLAUDE_CODE_SIGNAL_SOURCES: readonly (readonly [
  string,
  string,
])[] = [
  ["claude_code_cost_event", "observed_at"],
  ["claude_code_api_request", "started_at"],
  ["claude_code_error_event", "observed_at"],
  ["claude_code_permission_event", "observed_at"],
  ["claude_code_permission_mode_change", "observed_at"],
  ["claude_code_mcp_server_connection", "observed_at"],
  ["claude_code_tool_result", "observed_at"],
  ["claude_code_llm_request", "started_at"],
  ["claude_code_auth_event", "observed_at"],
  ["claude_code_plugin_event", "observed_at"],
  ["claude_code_lines_of_code", "observed_at"],
  ["claude_code_session_start", "observed_at"],
  ["claude_code_active_time", "observed_at"],
  ["claude_code_session_identity", "observed_at"],
];

const CANDIDATE_OBSERVATION_UNION = CLAUDE_CODE_SIGNAL_SOURCES.map(
  ([table, column]) =>
    `SELECT session_id, ${column} AS observed FROM ${table}
        WHERE ${column} GLOB ${CANONICAL_UTC_TIMESTAMP_GLOB_SQL}
          AND NOT EXISTS (
                SELECT 1 FROM claude_code_telemetry_sync_cursor f
                 WHERE f.source_key = ?1
                   AND f.session_id = ${table}.session_id
                   AND f.data_revision = ?3
                   AND NOT (COALESCE(f.last_error, '') = ?4
                            AND f.updated_at < ?5)
                   AND (f.delivered_protocol_version >= ?6
                        OR f.last_error IS NOT NULL)
                   AND ${table}.${column} <= f.synced_observed_to
              )`
).join("\n  UNION ALL ");

export async function loadClaudeCodeTelemetryCandidates(
  client: DesktopPrismaReadClient,
  sourceKey: string,
  limit: number,
  now: () => Date = () => new Date()
): Promise<ClaudeCodeTelemetryCandidate[]> {
  const absentRetryBefore = new Date(
    now().getTime() - SESSION_ABSENT_RETRY_COOLDOWN_MS
  ).toISOString();
  // lexical-timestamp-ok: every operand of the MAX and of the ORDER BY below
  // comes from CANDIDATE_OBSERVATION_UNION or ATTRIBUTION_CHANGED_OPERAND, each
  // GLOB-filtered to the fixed-width canonical UTC form upstream, so byte order
  // over them IS time order. The cursor columns the floor compares are only ever written from one
  // of those same filtered values.
  const rows = await client.$queryRawUnsafe<CandidateRow[]>(
    `SELECT o.session_id AS session_id,
            MAX(o.observed) AS latest_observed_at
       FROM (${CANDIDATE_OBSERVATION_UNION}
             UNION ALL ${ATTRIBUTION_CHANGED_OPERAND}) AS o
      GROUP BY o.session_id
      ORDER BY latest_observed_at ASC
      LIMIT ?2`,
    sourceKey,
    limit,
    effectiveDataRevision(),
    CLAUDE_CODE_TELEMETRY_SESSION_ABSENT_ERROR,
    absentRetryBefore,
    CLAUDE_CODE_TELEMETRY_REWALK_PROTOCOL_FLOOR
  );
  const candidates: ClaudeCodeTelemetryCandidate[] = [];
  for (const row of rows) {
    if (row.latest_observed_at) {
      candidates.push({
        sessionId: row.session_id,
        latestObservedAt: row.latest_observed_at,
      });
    }
  }
  return candidates;
}

const SESSION_ABSENT_RETRY_COOLDOWN_MS = 6 * 60 * 60 * 1000;

export const CLAUDE_CODE_TELEMETRY_SESSION_ABSENT_ERROR = "session_absent";

export const CLAUDE_CODE_TELEMETRY_REWALK_PROTOCOL_FLOOR = 3;

const ATTRIBUTION_CHANGED_OPERAND = `SELECT f.session_id, f.synced_observed_to AS observed
        FROM claude_code_telemetry_sync_cursor f
        JOIN claude_code_telemetry_attribution_input a
          ON a.session_id = f.session_id
       WHERE f.source_key = ?1
         AND f.last_error IS NULL
         AND f.synced_observed_to GLOB ${CANONICAL_UTC_TIMESTAMP_GLOB_SQL}
         AND a.digest IS NOT f.delivered_attribution_digest
         AND EXISTS (
               SELECT 1 FROM claude_code_cost_event c
                WHERE c.session_id = f.session_id
             )`;
