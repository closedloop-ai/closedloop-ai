import {
  BranchActivityAtomVersion,
  BranchActivityAttributionKind,
  BranchActivityEvidenceCompleteness,
  BranchActivitySource,
} from "@repo/api/src/types/branch-activity";
import { Prisma } from "@repo/database";
import {
  activeWriteParticipationSql,
  linkedSessionsSql,
} from "./session-link-facts";

const TRUSTED_FUTURE_SKEW_MS = 86_400_000;

const CANONICAL_SOURCES = [
  BranchActivitySource.GitHead,
  BranchActivitySource.PullRequestLifecycle,
  BranchActivitySource.PullRequestReview,
  BranchActivitySource.GitHubWebhook,
  BranchActivitySource.MonitoredSession,
] as const;

export function lastActivityOracleSql(
  organizationId: string,
  branchIds?: readonly string[]
): Prisma.Sql {
  return Prisma.sql`
    SELECT b.artifact_id::text AS target_id,
           COALESCE(
             latest_activity_atom.occurred_at,
             linked_session_activity.last_activity_at
           ) AS last_activity_at
    FROM branch_detail b
    CROSS JOIN LATERAL (
      SELECT b.artifact_id AS id, b.organization_id AS organization_id
    ) a
    LEFT JOIN LATERAL (
      SELECT atom.occurred_at
      FROM branch_activity_atoms atom
      WHERE atom.organization_id = a.organization_id
        AND atom.branch_artifact_id = a.id
        AND ${eligibleAtomSql()}
      ORDER BY atom.occurred_at DESC, atom.source ASC, atom.source_event_id ASC
      LIMIT 1
    ) latest_activity_atom ON TRUE
    LEFT JOIN LATERAL (
      SELECT (${linkedSessionsSql(
        Prisma.sql`MAX(sd.last_activity_at)`,
        activeWriteParticipationSql()
      )}
          AND isfinite(sd.last_activity_at)
          AND sd.last_activity_at <> TIMESTAMP '1970-01-01 00:00:00.000'
      ) AS last_activity_at
      WHERE latest_activity_atom.occurred_at IS NULL
      LIMIT 1
    ) linked_session_activity ON TRUE
    WHERE b.organization_id = ${organizationId}::uuid
      ${branchIds ? Prisma.sql`AND b.artifact_id = ANY (${[...branchIds]}::uuid[])` : Prisma.empty}
  `;
}

function eligibleAtomSql(): Prisma.Sql {
  return Prisma.sql`
    atom.version = ${BranchActivityAtomVersion.V1}
    AND atom.compatibility_alias_for_source_event_id IS NULL
    AND atom.source IN (${Prisma.join(CANONICAL_SOURCES)})
    AND COALESCE(atom.source_event_id = btrim(atom.source_event_id), FALSE)
    AND COALESCE(length(atom.source_event_id) BETWEEN 1 AND 512, FALSE)
    AND COALESCE(isfinite(atom.occurred_at), FALSE)
    AND COALESCE(
      atom.occurred_at <= atom.created_at + (${TRUSTED_FUTURE_SKEW_MS} * interval '1 millisecond'),
      FALSE
    )
    AND COALESCE(
      atom.completeness IN (
        ${BranchActivityEvidenceCompleteness.Complete},
        ${BranchActivityEvidenceCompleteness.Partial}
      ),
      FALSE
    )
    AND COALESCE(
      (
        atom.attribution_kind = ${BranchActivityAttributionKind.Branch}
        AND atom.pull_request_detail_id IS NULL
      )
      OR (
        atom.attribution_kind = ${BranchActivityAttributionKind.PullRequest}
        AND atom.pull_request_detail_id IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM pull_request_detail activity_pr
          WHERE activity_pr.id = atom.pull_request_detail_id
            AND activity_pr.organization_id = a.organization_id
            AND activity_pr.branch_artifact_id = a.id
        )
      ),
      FALSE
    )
  `;
}
