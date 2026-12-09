import { LinkType } from "@repo/api/src/types/artifact";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import { ArtifactType, Prisma } from "@repo/database";
import { BRANCH_ANALYTICS_ROLLUP_RECEIVE_OVERLAP_MS } from "./branch-analytics-rollup-contract";
import { activeWriteBranchParticipationSql } from "./branch-contribution-sql";

export function eligibleBranchSessionEventExistsSql(): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1
    FROM artifact_links al
    JOIN artifacts target
      ON target.id = al.target_id
      AND target.organization_id = artifact.organization_id
      AND target.type = ${ArtifactType.BRANCH}::"ArtifactType"
    WHERE al.organization_id = artifact.organization_id
      AND al.source_id = event.agent_session_id
      AND al.link_type = ${LinkType.RelatesTo}::"LinkType"
      AND ${branchAnalyticsSessionLinkKindSql()}
      AND ${activeWriteBranchParticipationSql()}
  )`;
}

export function branchSessionTokenEventInScopeSql(asOf: Date): Prisma.Sql {
  return Prisma.sql`(
    event.created_at <= ${asOf}
    AND event.input_tokens >= 0
    AND event.output_tokens >= 0
    AND event.cache_read_tokens >= 0
    AND event.cache_write_tokens >= 0
    AND (
      event.estimated_cost IS NULL
      OR event.estimated_cost >= 0
    )
  )`;
}

export function branchSessionTokenEventMalformedSql(): Prisma.Sql {
  return Prisma.sql`(
    event.input_tokens < 0
    OR event.output_tokens < 0
    OR event.cache_read_tokens < 0
    OR event.cache_write_tokens < 0
    OR (
      event.estimated_cost IS NOT NULL
      AND event.estimated_cost < 0
    )
  )`;
}

export function branchSessionReceivedSinceMaterializedSql(input: {
  organizationId: string;
  sessionId: Prisma.Sql;
  materializedAsOf: Prisma.Sql;
  asOf: Date;
}): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1
    FROM agent_session_token_events received
    WHERE received.agent_session_id = ${input.sessionId}
      AND received.created_at > GREATEST(
        ${input.materializedAsOf},
        (
          SELECT reconciled.reconciled_through_at
          FROM branch_analytics_rollup_states reconciled
          WHERE reconciled.organization_id = ${input.organizationId}::uuid
        )
      ) - ${BRANCH_ANALYTICS_ROLLUP_RECEIVE_OVERLAP_MS} * INTERVAL '1 millisecond'
      AND received.created_at <= ${input.asOf}
  )`;
}

export function branchAnalyticsSessionLinkKindSql(): Prisma.Sql {
  return Prisma.sql`(
    al.metadata->>'linkKind' = ${SessionArtifactLinkKind.SessionPr}
    OR al.metadata->>'linkKind' = ${SessionArtifactLinkKind.SessionBranch}
    OR al.metadata->'linkKinds' ? ${SessionArtifactLinkKind.SessionPrSet}
  )`;
}

export function branchSessionSyncedSinceMaterializedSql(input: {
  lastSyncedAt: Prisma.Sql;
  materializedAsOf: Prisma.Sql;
}): Prisma.Sql {
  return Prisma.sql`(
    ${input.lastSyncedAt} > ${input.materializedAsOf}
      - ${BRANCH_ANALYTICS_ROLLUP_RECEIVE_OVERLAP_MS} * INTERVAL '1 millisecond'
  )`;
}
