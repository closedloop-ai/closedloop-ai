import type { Prisma } from "./generated/client.js";
import {
  canonicalizeHealableTimestampSql,
  storedUtcDaySql,
} from "./session-timestamp-form.js";

const CANONICAL_INVOKED_AT_SQL =
  canonicalizeHealableTimestampSql("i.invoked_at");

export async function rebuildAgentComponentSessionUsageFromInvocations(
  tx: Prisma.TransactionClient,
  sessionIds: string[]
): Promise<void> {
  if (sessionIds.length === 0) {
    return;
  }
  const placeholders = sessionIds.map((_, index) => `$${index + 1}`).join(", ");
  await tx.$executeRawUnsafe(
    `DELETE FROM agent_component_session_usage WHERE session_id IN (${placeholders})`,
    ...sessionIds
  );
  await tx.$executeRawUnsafe(
    `WITH timestamp_event_branch AS (
       SELECT
         session_id,
         created_at,
         tool_name,
         CASE
           WHEN COUNT(DISTINCT COALESCE(git_branch, '')) = 1
             THEN MAX(git_branch)
           ELSE NULL
         END AS git_branch
       FROM events
       WHERE session_id IN (${placeholders})
       GROUP BY session_id, created_at, tool_name
     ),
     provider_event_branch AS (
       SELECT
         session_id,
         CAST(json_extract(data, '$.providerToolUseId') AS TEXT) AS provider_tool_use_id,
         CASE
           WHEN COUNT(DISTINCT COALESCE(git_branch, '')) = 1
             THEN MAX(git_branch)
           ELSE NULL
         END AS git_branch
       FROM events
       WHERE session_id IN (${placeholders})
         AND json_type(data, '$.providerToolUseId') = 'text'
       GROUP BY session_id, CAST(json_extract(data, '$.providerToolUseId') AS TEXT)
     )
     INSERT INTO agent_component_session_usage
       (session_id, component_kind, component_key, git_branch,
        agent_component_id, harness, invocations, error_count,
        component_version_hash, first_invoked_at, last_invoked_at, started_day)
     SELECT
       i.session_id,
       i.component_kind,
       i.component_key,
       COALESCE(
         i.git_branch,
         anchor_event.git_branch,
         provider_event_branch.git_branch,
         timestamp_event_branch.git_branch,
         ''
       ),
       MAX(i.local_component_id),
       COALESCE(NULLIF(s.harness, ''), 'claude'),
       COUNT(*),
       SUM(CASE
             -- FEA-4093: a Hook firing carries its own success fact (it anchors
             -- to a Timestamp, not an error-bearing event/agent), and a tool
             -- row persists its result's, so count succeeded=0 as an error.
             WHEN i.succeeded = 0 THEN 1
             WHEN i.anchor_kind = 'event' AND EXISTS (
               SELECT 1 FROM events e
                WHERE e.id = i.anchor_value
                  AND (lower(e.event_type) LIKE '%error%'
                       OR lower(e.event_type) LIKE '%fail%'
                       OR json_extract(e.data, '$.isError') = 1)
             ) THEN 1
             WHEN i.anchor_kind = 'agent' AND EXISTS (
               SELECT 1 FROM agents a
                WHERE a.id = i.anchor_value
                  AND (lower(a.status) LIKE '%error%'
                       OR lower(a.status) LIKE '%fail%')
             ) THEN 1
             ELSE 0
           END),
       CASE
         WHEN COUNT(i.definition_hash) = COUNT(*)
          AND COUNT(DISTINCT i.definition_hash) = 1
           THEN MAX(i.definition_hash)
         ELSE NULL
       END,
       ${invokedAtBoundSql("MIN")},
       ${invokedAtBoundSql("MAX")},
       ${storedUtcDaySql("s.started_at")}
     FROM agent_component_invocations i
     JOIN sessions s ON s.id = i.session_id
     LEFT JOIN events anchor_event
       ON i.anchor_kind = 'event'
      AND anchor_event.id = i.anchor_value
      AND anchor_event.session_id = i.session_id
     LEFT JOIN provider_event_branch
       ON i.anchor_kind = 'event'
      AND provider_event_branch.session_id = i.session_id
      AND provider_event_branch.provider_tool_use_id = i.provider_tool_use_id
     LEFT JOIN timestamp_event_branch
       ON i.anchor_kind = 'timestamp'
      AND timestamp_event_branch.session_id = i.session_id
      AND timestamp_event_branch.created_at = i.invoked_at
      AND timestamp_event_branch.tool_name = CASE
        WHEN i.component_kind = 'skill' THEN 'Skill'
        ELSE i.raw_name
      END
     WHERE i.session_id IN (${placeholders})
     GROUP BY i.session_id, i.component_kind, i.component_key,
              COALESCE(
                i.git_branch,
                anchor_event.git_branch,
                provider_event_branch.git_branch,
                timestamp_event_branch.git_branch,
                ''
              ),
              s.harness, s.started_at`,
    ...sessionIds
  );
}

function invokedAtBoundSql(aggregate: "MIN" | "MAX"): string {
  return `CASE
         WHEN COUNT(${CANONICAL_INVOKED_AT_SQL}) = COUNT(i.invoked_at)
           THEN ${aggregate}(${CANONICAL_INVOKED_AT_SQL})
         ELSE ${aggregate}(i.invoked_at)
       END`;
}
