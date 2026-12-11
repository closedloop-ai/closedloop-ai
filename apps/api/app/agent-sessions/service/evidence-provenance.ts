import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  type AttributionRelationshipKind,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import {
  EVIDENCE_TO_PROVENANCE_KIND,
  evidenceProvenanceKind,
  provenanceKindStrength,
  RELATIONSHIP_STRENGTH,
} from "@repo/api/src/types/attribution-provenance-kind";
import { BranchParticipationKind } from "@repo/api/src/types/branch";
import type { ProvenanceRelationshipKind } from "@repo/api/src/types/provenance-relationship";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-pr-link-metadata";
import { Prisma, withDb } from "@repo/database";
import { branchLaneParticipationSql } from "./link-participation-sql";
import {
  branchLaneParticipationKind,
  linkTypesForKinds,
  PARTICIPATION_TO_KIND,
  relatedSessionSearchHaystack,
  sessionProvenanceLinkWhere,
  type TargetedSessionProvenanceContribution,
  type TargetedSessionProvenancePage,
  type TargetedSessionProvenancePageRow,
  targetedSessionProvenancePage,
} from "./provenance-eligibility";

export async function readEvidenceProvenanceContributions(params: {
  organizationId: string;
  artifactIds: readonly string[];
  kinds: readonly ProvenanceRelationshipKind[];
}): Promise<TargetedSessionProvenanceContribution[]> {
  const targetIds = [...new Set(params.artifactIds)];
  if (targetIds.length === 0) {
    return [];
  }
  const relationshipKinds = evidenceKindsFor(params.kinds);
  const [evidence, links] = await Promise.all([
    relationshipKinds.length === 0
      ? []
      : withDb(
          (db) => db.$queryRaw<
            {
              targetArtifactId: string;
              agentSessionId: string;
              relationshipKind: string;
              occurredAt: Date;
            }[]
          >`
            SELECT target_artifact_id AS "targetArtifactId",
              agent_session_id AS "agentSessionId",
              relationship_kind AS "relationshipKind",
              max(coalesce(effective_at, invoked_at, created_at)) AS "occurredAt"
            FROM agent_session_operation_evidence
            WHERE organization_id = ${params.organizationId}::uuid
              AND target_artifact_id = ANY(${targetIds}::uuid[])
              AND relationship_kind = ANY(${relationshipKinds}::text[])
              AND ${receiptBoundEvidenceSql()}
            GROUP BY target_artifact_id, agent_session_id, relationship_kind
          `
        ),
    withDb((db) =>
      db.artifactLink.findMany({
        where: {
          AND: [
            sessionProvenanceLinkWhere(
              params.organizationId,
              targetIds,
              params.kinds
            ),
            branchLaneLinkWhere(),
          ],
        },
        select: {
          sourceId: true,
          targetId: true,
          branchParticipation: true,
          metadata: true,
          lastContributedAt: true,
          createdAt: true,
        },
      })
    ),
  ]);
  return [
    ...evidence.flatMap((row) => {
      const kind = evidenceProvenanceKind(row.relationshipKind);
      return kind
        ? [
            {
              targetId: row.targetArtifactId,
              sessionArtifactId: row.agentSessionId,
              kind,
              occurredAt: row.occurredAt,
            },
          ]
        : [];
    }),
    ...links.flatMap((link) => {
      const kind = branchLaneParticipationKind(link);
      return kind
        ? [
            {
              targetId: link.targetId,
              sessionArtifactId: link.sourceId,
              kind,
              occurredAt: link.lastContributedAt ?? link.createdAt,
            },
          ]
        : [];
    }),
  ];
}

export function branchLaneLinkWhere(): Prisma.ArtifactLinkWhereInput {
  return {
    OR: [
      { branchParticipation: { not: null } },
      { metadata: { path: ["prRefs"], not: Prisma.AnyNull } },
      {
        metadata: {
          path: ["linkKind"],
          equals: SessionArtifactLinkKind.SessionPr,
        },
      },
      {
        metadata: {
          path: ["linkKind"],
          equals: SessionArtifactLinkKind.SessionBranch,
        },
      },
      {
        metadata: {
          path: ["linkKinds"],
          array_contains: [SessionArtifactLinkKind.SessionBranch],
        },
      },
    ],
  };
}

function evidenceKindsFor(
  kinds: readonly ProvenanceRelationshipKind[]
): AttributionRelationshipKind[] {
  return RELATIONSHIP_STRENGTH.filter((relationship) =>
    kinds.includes(EVIDENCE_TO_PROVENANCE_KIND[relationship])
  );
}

export function strongestContributionsBySession(
  rows: readonly TargetedSessionProvenanceContribution[],
  eligibleKinds: readonly ProvenanceRelationshipKind[]
): TargetedSessionProvenanceContribution[] {
  const eligible = new Set<ProvenanceRelationshipKind>(eligibleKinds);
  const held = new Map<string, TargetedSessionProvenanceContribution>();
  for (const row of rows) {
    if (!eligible.has(row.kind)) {
      continue;
    }
    const key = `${row.targetId}\u0000${row.sessionArtifactId}`;
    const current = held.get(key);
    if (current === undefined) {
      held.set(key, row);
      continue;
    }
    held.set(key, {
      ...current,
      kind:
        provenanceKindStrength(row.kind) < provenanceKindStrength(current.kind)
          ? row.kind
          : current.kind,
      occurredAt:
        row.occurredAt > current.occurredAt
          ? row.occurredAt
          : current.occurredAt,
    });
  }
  return [...held.values()];
}

export async function readLatestEvidenceProvenanceContributionsForTargets(params: {
  organizationId: string;
  artifactIds: readonly string[];
  kinds: readonly ProvenanceRelationshipKind[];
  limit: number;
  sessionArtifactIds?: readonly string[];
  sessionSearch?: string;
}): Promise<TargetedSessionProvenancePage> {
  const { organizationId } = params;
  const targetIds = [...new Set(params.artifactIds)];
  if (targetIds.length === 0) {
    return { contributions: [], totalByTarget: new Map() };
  }
  const kindsByStrength = [...new Set(params.kinds)].sort(
    (a, b) => provenanceKindStrength(a) - provenanceKindStrength(b)
  );

  const rows = await withDb(
    (db) => db.$queryRaw<TargetedSessionProvenancePageRow[]>`
      WITH eligible AS (
        SELECT contribution."targetId",
          -- ISS-12817 (PLN-2251 M5): a session's copies are one logical session.
          COALESCE(logical.canonical_copy_id, contribution."sessionArtifactId") AS "sessionArtifactId",
          array_position(${kindsByStrength}::text[], contribution.kind) AS strength,
          contribution."occurredAt"
        FROM (${eligibleEvidenceContributionsSql({
          organizationId,
          kinds: kindsByStrength,
          targetSql: (column) =>
            Prisma.sql`${column} = ANY(${targetIds}::uuid[])`,
          ...(params.sessionArtifactIds === undefined
            ? {}
            : { sessionArtifactIds: params.sessionArtifactIds }),
        })}) contribution
        LEFT JOIN session_detail logical
          ON logical.artifact_id = contribution."sessionArtifactId"
        WHERE (
            ${params.sessionSearch === undefined}
            OR EXISTS (
              SELECT 1
              FROM artifacts source
              INNER JOIN session_detail session ON session.artifact_id = source.id
              WHERE source.id = contribution."sessionArtifactId"
                AND source.organization_id = ${organizationId}::uuid
                AND strpos(${relatedSessionSearchHaystack()}, lower(${params.sessionSearch ?? ""})) > 0
            )
          )
      ),
      folded AS (
        SELECT "targetId",
          "sessionArtifactId",
          min(strength) AS strength,
          max("occurredAt") AS "occurredAt"
        FROM eligible
        GROUP BY "targetId", "sessionArtifactId"
      ),
      ranked AS (
        SELECT "targetId",
          "sessionArtifactId",
          strength,
          "occurredAt",
          COUNT(*) OVER (PARTITION BY "targetId") AS total,
          ROW_NUMBER() OVER (
            PARTITION BY "targetId"
            ORDER BY "occurredAt" DESC, "sessionArtifactId" ASC
          ) AS target_rank
        FROM folded
      )
      SELECT "targetId",
        "sessionArtifactId",
        (${kindsByStrength}::text[])[strength] AS kind,
        "occurredAt",
        total
      FROM ranked
      WHERE target_rank <= ${Math.max(1, params.limit)}
      ORDER BY "targetId" ASC, target_rank ASC
    `
  );
  return targetedSessionProvenancePage(rows);
}

export function eligibleEvidenceContributionsSql(input: {
  organizationId: string;
  kinds: readonly ProvenanceRelationshipKind[];
  targetSql: (column: Prisma.Sql) => Prisma.Sql;
  sessionArtifactIds?: readonly string[];
}): Prisma.Sql {
  const { organizationId } = input;
  const kinds = [...new Set(input.kinds)];
  const relationshipKinds = evidenceKindsFor(kinds);
  const participations = Object.values(BranchParticipationKind);
  const sessionFilter = (column: Prisma.Sql) =>
    Prisma.sql`(${input.sessionArtifactIds === undefined} OR ${column} = ANY(${input.sessionArtifactIds ?? []}::uuid[]))`;
  return Prisma.sql`SELECT contribution.*
    FROM (
      SELECT target_artifact_id AS "targetId",
        agent_session_id AS "sessionArtifactId",
        (${relationshipKinds.map((relationship) => EVIDENCE_TO_PROVENANCE_KIND[relationship])}::text[])[
          array_position(${relationshipKinds}::text[], relationship_kind)
        ] AS kind,
        coalesce(effective_at, invoked_at, created_at) AS "occurredAt"
      FROM agent_session_operation_evidence
      WHERE organization_id = ${organizationId}::uuid
        AND ${input.targetSql(Prisma.sql`target_artifact_id`)}
        AND relationship_kind = ANY(${relationshipKinds}::text[])
        AND ${receiptBoundEvidenceSql()}
        AND ${sessionFilter(Prisma.sql`agent_session_id`)}
      UNION ALL
      SELECT al.target_id AS "targetId",
        al.source_id AS "sessionArtifactId",
        (${participations.map((participation) => PARTICIPATION_TO_KIND[participation])}::text[])[
          array_position(${participations}::text[], ${branchLaneParticipationSql()})
        ] AS kind,
        COALESCE(al.last_contributed_at, al.created_at) AS "occurredAt"
      FROM artifact_links al
      INNER JOIN artifacts source
        ON source.id = al.source_id
        AND source.organization_id = ${organizationId}::uuid
        AND source.type = ${ArtifactType.Session}::"ArtifactType"
      INNER JOIN session_detail session
        ON session.artifact_id = source.id
      INNER JOIN artifacts target
        ON target.id = al.target_id
        AND target.organization_id = ${organizationId}::uuid
      WHERE al.organization_id = ${organizationId}::uuid
        AND ${input.targetSql(Prisma.sql`al.target_id`)}
        AND al.link_type = ANY(${linkTypesForKinds(kinds)}::"LinkType"[])
        AND ${sessionFilter(Prisma.sql`al.source_id`)}
    ) contribution
    WHERE contribution.kind = ANY(${kinds}::text[])`;
}

export function receiptBoundEvidenceSql(): Prisma.Sql {
  return Prisma.sql`(receipt_id IS NOT NULL OR source = ${OperationSource.Repository})`;
}
