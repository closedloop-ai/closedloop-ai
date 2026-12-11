import { AgentComponentInvocationAttributionStatus } from "@repo/api/src/types/agent-component-invocation";
import type { Prisma } from "./generated/client.js";

export async function relinkInvocationRows(
  tx: Prisma.TransactionClient,
  sessionIds: string[]
): Promise<void> {
  if (sessionIds.length === 0) {
    return;
  }
  const placeholders = sessionIds.map((_, index) => `$${index + 1}`).join(", ");
  const ambiguousParam = `$${sessionIds.length + 1}`;
  const matchedParam = `$${sessionIds.length + 2}`;
  const unmatchedParam = `$${sessionIds.length + 3}`;
  const unresolvedParam = `$${sessionIds.length + 4}`;
  await tx.$executeRawUnsafe(
    `WITH component_matches AS (
       SELECT invocation.id AS invocation_id,
              COUNT(component.id) AS match_count,
              MIN(component.id) AS matched_component_id
         FROM agent_component_invocations invocation
         LEFT JOIN agent_components component
           ON component.component_kind = invocation.component_kind
          AND component.component_key = invocation.component_key
        WHERE invocation.session_id IN (${placeholders})
        GROUP BY invocation.id
     )
     UPDATE agent_component_invocations
        SET local_component_id = CASE
              WHEN cm.match_count = 1 THEN cm.matched_component_id
              ELSE NULL
            END,
            local_component_version_id = CASE
              WHEN agent_component_invocations.definition_hash IS NULL OR
                   cm.match_count <> 1
                THEN NULL
              ELSE (
                SELECT av.id FROM agent_component_versions av
                 WHERE av.id = agent_component_invocations.local_component_version_id
                   AND av.component_kind = agent_component_invocations.component_kind
                   AND av.component_key = agent_component_invocations.component_key
              )
            END,
            attribution_status = CASE
              WHEN cm.match_count > 1 THEN ${ambiguousParam}
              WHEN agent_component_invocations.definition_hash IS NOT NULL AND
                   cm.match_count = 1
                THEN ${matchedParam}
              WHEN agent_component_invocations.definition_hash IS NOT NULL
                THEN ${unmatchedParam}
              ELSE ${unresolvedParam}
            END
       FROM component_matches cm
      WHERE cm.invocation_id = agent_component_invocations.id
        AND agent_component_invocations.session_id IN (${placeholders})`,
    ...sessionIds,
    AgentComponentInvocationAttributionStatus.Ambiguous,
    AgentComponentInvocationAttributionStatus.Matched,
    AgentComponentInvocationAttributionStatus.Unmatched,
    AgentComponentInvocationAttributionStatus.Unresolved
  );
}
