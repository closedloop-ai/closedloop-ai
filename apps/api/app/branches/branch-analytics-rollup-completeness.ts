import { Prisma } from "@repo/database";
import {
  BRANCH_ANALYTICS_ROLLUP_SOURCE,
  type BranchAnalyticsRollupIncompleteSessionRow,
  type BranchAnalyticsRollupReadClient,
} from "./branch-analytics-rollup-contract";
import { eligibleBranchSessionEventExistsSql } from "./branch-analytics-rollup-sql";

export function selectIncompleteMaterializedSessions(
  db: BranchAnalyticsRollupReadClient,
  input: {
    organizationId: string;
    sessionIds: readonly string[];
    asOf: Date;
  }
): Promise<BranchAnalyticsRollupIncompleteSessionRow[]> {
  return db.$queryRaw<BranchAnalyticsRollupIncompleteSessionRow[]>(Prisma.sql`
    WITH requested_sessions AS MATERIALIZED (
      SELECT DISTINCT unnest(${[...input.sessionIds]}::uuid[]) AS id
    )
    SELECT requested.id AS "agentSessionId"
    FROM requested_sessions requested
    JOIN session_detail session
      ON session.artifact_id = requested.id
    JOIN artifacts artifact
      ON artifact.id = session.artifact_id
    CROSS JOIN LATERAL (
      SELECT
        event.agent_session_id,
        event.event_created_at
      FROM agent_session_token_events event
      WHERE event.agent_session_id = requested.id
        AND event.created_at <= ${input.asOf}
      ORDER BY event.event_created_at DESC
      LIMIT 1
    ) event
    CROSS JOIN LATERAL (
      SELECT MAX(rollup.source_max_event_created_at) AS source_max_event_created_at
      FROM branch_analytics_session_rollups rollup
      WHERE rollup.organization_id = ${input.organizationId}::uuid
        AND rollup.session_artifact_id = requested.id
        AND rollup.source = ${BRANCH_ANALYTICS_ROLLUP_SOURCE}
    ) materialized_watermark
    WHERE artifact.organization_id = ${input.organizationId}::uuid
      AND ${eligibleBranchSessionEventExistsSql()}
      AND (
        materialized_watermark.source_max_event_created_at IS NULL
        OR materialized_watermark.source_max_event_created_at < event.event_created_at
      )
    LIMIT 1
  `);
}
