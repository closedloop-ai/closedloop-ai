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
import { UNCOMPUTED_SESSION_LAST_ACTIVITY_MS } from "@repo/lib/branches/branch-last-active";

export function branchContributorExistsSql(contributorUserId: string) {
  return Prisma.sql`EXISTS (
    SELECT 1
    FROM artifact_links al
    INNER JOIN artifacts session_artifact
      ON session_artifact.id = al.source_id
    INNER JOIN session_detail sd
      ON sd.artifact_id = session_artifact.id
    WHERE al.organization_id = a.organization_id
      AND al.target_id = a.id
      AND al.link_type = ${LinkType.RelatesTo}::"LinkType"
      AND session_artifact.organization_id = a.organization_id
      AND session_artifact.type = ${ArtifactType.SESSION}::"ArtifactType"
      AND session_artifact.created_by_id = ${contributorUserId}::uuid
      AND ${activeWriteBranchParticipationSql()}
  )`;
}

export function branchLinkedSessionExistsSql() {
  return Prisma.sql`EXISTS (${branchLinkedSessionSelectSql(Prisma.sql`1`)})`;
}

export function branchLinkedSessionCountSql() {
  return Prisma.sql`(${branchLinkedSessionSelectSql(
    Prisma.sql`COUNT(DISTINCT COALESCE(sd.canonical_copy_id, al.source_id))::int`
  )})`;
}

export function branchLinkedSessionLastActivitySql() {
  return Prisma.sql`(${branchLinkedSessionSelectSql(
    Prisma.sql`MAX(sd.last_activity_at)`
  )}
      AND isfinite(sd.last_activity_at)
      AND sd.last_activity_at <> ${uncomputedSessionLastActivitySql()}
  )`;
}

function uncomputedSessionLastActivitySql(): Prisma.Sql {
  const literal = new Date(UNCOMPUTED_SESSION_LAST_ACTIVITY_MS)
    .toISOString()
    .replace("T", " ")
    .replace("Z", "");
  return Prisma.raw(`TIMESTAMP '${literal}'`);
}

function branchLinkedSessionSelectSql(projection: Prisma.Sql) {
  return Prisma.sql`
    SELECT ${projection}
    FROM artifact_links al
    INNER JOIN artifacts session_artifact
      ON session_artifact.id = al.source_id
    INNER JOIN session_detail sd
      ON sd.artifact_id = session_artifact.id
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
      AND ${activeWriteBranchParticipationSql()}
  `;
}

export function branchProductWroteExistsSql() {
  return Prisma.sql`EXISTS (
    SELECT 1
    FROM artifact_links al
    INNER JOIN artifacts session_artifact
      ON session_artifact.id = al.source_id
    INNER JOIN session_detail sd
      ON sd.artifact_id = session_artifact.id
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
      AND al.branch_participation = ${BranchParticipationKind.Wrote}
  )`;
}

export async function branchHasLinkedSession(
  db: { $queryRaw: <T>(query: Prisma.Sql) => Promise<T> },
  organizationId: string,
  branchId: string
): Promise<boolean> {
  const rows = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT a.id
    FROM artifacts a
    WHERE a.id = ${branchId}::uuid
      AND a.organization_id = ${organizationId}::uuid
      AND a.type = ${ArtifactType.BRANCH}::"ArtifactType"
      AND ${branchLinkedSessionExistsSql()}
    LIMIT 1
  `);
  return rows.length > 0;
}

export function activeWriteBranchParticipationSql() {
  return Prisma.sql`(
    al.branch_participation = ${BranchParticipationKind.Wrote}
    OR (
      al.branch_participation IS NULL
      AND NOT ${reviewedParticipationMetadataSql()}
    )
  )`;
}

function reviewedParticipationMetadataSql() {
  return Prisma.sql`(
    ${metadataBranchParticipationSql(BranchParticipationKind.Reviewed)}
    OR (
      NOT ${hasMetadataBranchParticipationSql()}
      AND NOT ${metadataRelationTypeSql(SessionPrRelationType.Created)}
      AND ${metadataRelationTypeSql(SessionPrRelationType.Reviewed)}
    )
    OR (
      NOT ${hasMetadataBranchParticipationSql()}
      AND NOT ${metadataRelationTypeSql(SessionPrRelationType.Created)}
      AND NOT ${metadataRelationTypeSql(SessionPrRelationType.Reviewed)}
      AND NOT ${metadataBranchWriteRelationSql()}
      AND ${metadataReviewEvidenceSql()}
    )
  )`;
}

function hasMetadataBranchParticipationSql() {
  return Prisma.sql`COALESCE(
    al.metadata ->> 'branchParticipation' IN (
      ${BranchParticipationKind.Wrote},
      ${BranchParticipationKind.Reviewed}
    ),
    FALSE
  )`;
}

function metadataBranchParticipationSql(kind: BranchParticipationKind) {
  return Prisma.sql`COALESCE(
    al.metadata ->> 'branchParticipation' = ${kind},
    FALSE
  )`;
}

function metadataRelationTypeSql(relationType: SessionPrRelationType) {
  return Prisma.sql`COALESCE(
    jsonb_typeof(al.metadata -> 'relationTypes') = 'array'
    AND (al.metadata -> 'relationTypes') ? ${relationType},
    FALSE
  )`;
}

function metadataBranchWriteRelationSql() {
  return Prisma.sql`COALESCE(
    al.metadata ->> 'relation' IN (
      ${ArtifactRefRelation.Created},
      ${ArtifactRefRelation.Output}
    ),
    FALSE
  )`;
}

function metadataReviewEvidenceSql() {
  return Prisma.sql`(
    COALESCE(al.metadata ->> 'relation' = ${ArtifactRefRelation.Reviewed}, FALSE)
    OR COALESCE(al.metadata ->> 'method' = ${ArtifactRefMethod.PrReviewFeedbackCommand}, FALSE)
    OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements(
        CASE
          WHEN jsonb_typeof(al.metadata -> 'branchLifecycleEvents') = 'array'
            THEN al.metadata -> 'branchLifecycleEvents'
          ELSE '[]'::jsonb
        END
      ) AS event
      WHERE event ->> 'kind' = ${BranchLifecycleBoundaryKind.ReviewFeedback}
    )
  )`;
}

export function appendBranchCandidateLocRangePredicate(
  predicates: Prisma.Sql[],
  min: number | undefined,
  max: number | undefined
) {
  if (min === undefined && max === undefined) {
    return;
  }
  const bounds: Prisma.Sql[] = [];
  if (min !== undefined) {
    bounds.push(Prisma.sql`b.file_change_raw_total >= ${min}`);
  }
  if (max !== undefined) {
    bounds.push(Prisma.sql`b.file_change_raw_total <= ${max}`);
  }
  predicates.push(Prisma.sql`(${Prisma.join(bounds, " AND ")})`);
}

export function branchLocChangeSumSql(): Prisma.Sql {
  return Prisma.sql`(
    SELECT COALESCE(SUM(COALESCE(fc.additions, 0) + COALESCE(fc.deletions, 0)), 0)
    FROM branch_file_changes fc
    WHERE fc.branch_artifact_id = a.id
  )`;
}

export function branchLocEnrichedExistsSql(): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1
    FROM branch_file_changes fc
    WHERE fc.branch_artifact_id = a.id
  )`;
}
