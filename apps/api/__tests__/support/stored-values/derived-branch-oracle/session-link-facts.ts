import { LinkType } from "@repo/api/src/types/artifact";
import {
  BranchLifecycleBoundaryKind,
  BranchParticipationKind,
} from "@repo/api/src/types/branch";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { ArtifactType, Prisma } from "@repo/database";

export function sessionLinkFactsOracleSql(
  organizationId: string,
  branchIds?: readonly string[]
): Prisma.Sql {
  return Prisma.sql`
    SELECT a.id::text AS target_id,
           EXISTS (${linkedSessionsSql(
             Prisma.sql`1`,
             Prisma.sql`al.branch_participation = ${BranchParticipationKind.Wrote}`
           )}) AS has_wrote_session,
           (${linkedSessionsSql(
             Prisma.sql`COUNT(DISTINCT COALESCE(sd.canonical_copy_id, al.source_id))::int`,
             activeWriteParticipationSql()
           )}) AS session_count
    FROM artifacts a
    WHERE a.organization_id = ${organizationId}::uuid
      AND a.type = ${ArtifactType.BRANCH}::"ArtifactType"
      ${branchIds ? Prisma.sql`AND a.id = ANY (${[...branchIds]}::uuid[])` : Prisma.empty}
  `;
}

export type SessionLinkFactsRow = {
  branchId: string;
  hasWroteSession: boolean;
  sessionCount: number;
};

export async function readSessionLinkFactsParity(
  db: { $queryRaw: <T>(query: Prisma.Sql) => Promise<T> },
  organizationId: string
): Promise<{ stored: SessionLinkFactsRow[]; oracle: SessionLinkFactsRow[] }> {
  const rows = await db.$queryRaw<
    {
      branchId: string;
      storedWrote: boolean;
      storedCount: number;
      oracleWrote: boolean;
      oracleCount: number;
    }[]
  >(Prisma.sql`
    SELECT oracle.target_id AS "branchId",
           bd.has_wrote_session AS "storedWrote", bd.session_count AS "storedCount",
           oracle.has_wrote_session AS "oracleWrote", oracle.session_count AS "oracleCount"
    FROM (${sessionLinkFactsOracleSql(organizationId)}) oracle
    INNER JOIN branch_detail bd ON bd.artifact_id = oracle.target_id::uuid
    ORDER BY oracle.target_id
  `);
  return {
    stored: rows.map((row) => ({
      branchId: row.branchId,
      hasWroteSession: row.storedWrote,
      sessionCount: row.storedCount,
    })),
    oracle: rows.map((row) => ({
      branchId: row.branchId,
      hasWroteSession: row.oracleWrote,
      sessionCount: row.oracleCount,
    })),
  };
}

export function linkedSessionsSql(
  projection: Prisma.Sql,
  participation: Prisma.Sql
): Prisma.Sql {
  return Prisma.sql`
    SELECT ${projection}
    FROM artifact_links al
    INNER JOIN artifacts session_artifact ON session_artifact.id = al.source_id
    INNER JOIN session_detail sd ON sd.artifact_id = session_artifact.id
    WHERE al.organization_id = a.organization_id
      AND al.target_id = a.id
      AND al.link_type = ${LinkType.RelatesTo}::"LinkType"
      AND session_artifact.organization_id = a.organization_id
      AND session_artifact.type = ${ArtifactType.SESSION}::"ArtifactType"
      AND (
        al.metadata ->> 'linkKind' IN (
          ${SessionArtifactLinkKind.SessionPr},
          ${SessionArtifactLinkKind.SessionBranch}
        )
        OR al.metadata -> 'linkKinds' @> ${JSON.stringify([
          SessionArtifactLinkKind.SessionPrSet,
        ])}::jsonb
      )
      AND ${participation}
  `;
}

export function activeWriteParticipationSql(): Prisma.Sql {
  const hasMetadataParticipation = Prisma.sql`COALESCE(
    al.metadata ->> 'branchParticipation' IN (
      ${BranchParticipationKind.Wrote}, ${BranchParticipationKind.Reviewed}
    ), FALSE)`;
  const relationType = (type: SessionPrRelationType) => Prisma.sql`COALESCE(
    jsonb_typeof(al.metadata -> 'relationTypes') = 'array'
    AND (al.metadata -> 'relationTypes') ? ${type}, FALSE)`;
  const reviewEvidence = Prisma.sql`(
    COALESCE(al.metadata ->> 'relation' = ${ArtifactRefRelation.Reviewed}, FALSE)
    OR COALESCE(al.metadata ->> 'method' = ${ArtifactRefMethod.PrReviewFeedbackCommand}, FALSE)
    OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(al.metadata -> 'branchLifecycleEvents') = 'array'
             THEN al.metadata -> 'branchLifecycleEvents' ELSE '[]'::jsonb END
      ) AS event
      WHERE event ->> 'kind' = ${BranchLifecycleBoundaryKind.ReviewFeedback}
    )
  )`;
  const writeRelation = Prisma.sql`COALESCE(
    al.metadata ->> 'relation' IN (
      ${ArtifactRefRelation.Created}, ${ArtifactRefRelation.Output}
    ), FALSE)`;
  const created = relationType(SessionPrRelationType.Created);
  const reviewed = relationType(SessionPrRelationType.Reviewed);
  return Prisma.sql`(
    al.branch_participation = ${BranchParticipationKind.Wrote}
    OR (
      al.branch_participation IS NULL
      AND NOT (
        COALESCE(al.metadata ->> 'branchParticipation' = ${BranchParticipationKind.Reviewed}, FALSE)
        OR (NOT ${hasMetadataParticipation} AND NOT ${created} AND ${reviewed})
        OR (
          NOT ${hasMetadataParticipation} AND NOT ${created} AND NOT ${reviewed}
          AND NOT ${writeRelation} AND ${reviewEvidence}
        )
      )
    )
  )`;
}
