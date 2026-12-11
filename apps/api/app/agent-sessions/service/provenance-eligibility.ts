import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import {
  BranchLifecycleBoundaryKind,
  BranchParticipationKind,
  normalizeBranchParticipationKind,
} from "@repo/api/src/types/branch";
import {
  ProvenanceRelationshipKind,
  RELATED_SESSION_ELIGIBLE_KINDS,
} from "@repo/api/src/types/provenance-relationship";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  deriveBranchParticipationFromMetadata,
  parseSessionPrLinkMetadata,
  persistedArtifactRefRelationSchema,
  roleFromMethod,
  SessionArtifactLinkKind,
  SessionArtifactLinkRole,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { hasSessionPrLinkKind } from "@repo/api/src/types/session-pr-link-metadata";
import { Prisma, withDb } from "@repo/database";
import { z } from "zod";

const RELATION_TO_KIND: Record<
  ArtifactRefRelation,
  ProvenanceRelationshipKind
> = {
  [ArtifactRefRelation.Created]: ProvenanceRelationshipKind.Contribution,
  [ArtifactRefRelation.Output]: ProvenanceRelationshipKind.Contribution,
  [ArtifactRefRelation.Reviewed]: ProvenanceRelationshipKind.Comment,
  [ArtifactRefRelation.Input]: ProvenanceRelationshipKind.Usage,
  [ArtifactRefRelation.Workspace]: ProvenanceRelationshipKind.Usage,
  [ArtifactRefRelation.Referenced]: ProvenanceRelationshipKind.Reference,
};

const ROLE_TO_KIND: Record<
  SessionArtifactLinkRole,
  ProvenanceRelationshipKind
> = {
  [SessionArtifactLinkRole.Input]: ProvenanceRelationshipKind.Usage,
  [SessionArtifactLinkRole.Workspace]: ProvenanceRelationshipKind.Usage,
  [SessionArtifactLinkRole.Referenced]: ProvenanceRelationshipKind.Reference,
};

const ROLE_LOOKUP = new Map<string, SessionArtifactLinkRole>(
  Object.keys(ROLE_TO_KIND).map((role) => [
    role,
    role as SessionArtifactLinkRole,
  ])
);

const linkClassificationMetadataSchema = z
  .object({
    relation: persistedArtifactRefRelationSchema,
    role: z.string().optional(),
    method: z.string().optional(),
    isPrimary: z.boolean().optional(),
  })
  .passthrough();

function roleForLink(
  role: string | undefined,
  method: string | undefined,
  isPrimary: boolean
): SessionArtifactLinkRole | undefined {
  const stated = role === undefined ? undefined : ROLE_LOOKUP.get(role);
  if (stated !== undefined) {
    return stated;
  }
  return method === undefined ? undefined : roleFromMethod(method, isPrimary);
}

const KIND_TO_LINK_TYPE: Record<ProvenanceRelationshipKind, LinkType | null> = {
  [ProvenanceRelationshipKind.Contribution]: LinkType.RelatesTo,
  [ProvenanceRelationshipKind.Comment]: LinkType.RelatesTo,
  [ProvenanceRelationshipKind.Usage]: LinkType.RelatesTo,
  [ProvenanceRelationshipKind.Reference]: LinkType.RelatesTo,
  [ProvenanceRelationshipKind.Production]: LinkType.Produces,
  [ProvenanceRelationshipKind.Invocation]: null,
};

export function linkTypesForKinds(
  kinds: readonly ProvenanceRelationshipKind[]
): LinkType[] {
  return [
    ...new Set(
      kinds
        .map((kind) => KIND_TO_LINK_TYPE[kind])
        .filter((linkType): linkType is LinkType => linkType !== null)
    ),
  ];
}

const MAX_PROVENANCE_COMPONENT_IN_IDS = 1000;

export type SessionProvenanceEvidence = {
  sessionArtifactId: string;
  kind: ProvenanceRelationshipKind;
};

export type SessionProvenanceContribution = SessionProvenanceEvidence & {
  occurredAt: Date;
};

export type TargetedSessionProvenanceContribution =
  SessionProvenanceContribution & {
    targetId: string;
  };

export type TargetedSessionProvenancePage = {
  contributions: TargetedSessionProvenanceContribution[];
  totalByTarget: Map<string, number>;
};

export const PARTICIPATION_TO_KIND: Record<
  BranchParticipationKind,
  ProvenanceRelationshipKind
> = {
  [BranchParticipationKind.Wrote]: ProvenanceRelationshipKind.Contribution,
  [BranchParticipationKind.Reviewed]: ProvenanceRelationshipKind.Comment,
};

function participationForLink(link: {
  branchParticipation?: string | null;
  metadata: unknown;
}): BranchParticipationKind | undefined {
  const stated = normalizeBranchParticipationKind(link.branchParticipation);
  if (stated !== undefined) {
    return stated;
  }
  return deriveBranchParticipationFromMetadata(
    parseSessionPrLinkMetadata(link.metadata)
  );
}

export function participationProvenanceKind(link: {
  branchParticipation?: string | null;
  metadata: unknown;
}): ProvenanceRelationshipKind | undefined {
  const participation = participationForLink(link);
  return participation === undefined
    ? undefined
    : PARTICIPATION_TO_KIND[participation];
}

const linkKindsSchema = z
  .object({
    linkKind: z.string().nullish(),
    linkKinds: z.array(z.string()).nullish(),
  })
  .loose();

export function branchLaneParticipationKind(link: {
  branchParticipation?: string | null;
  metadata: unknown;
}): ProvenanceRelationshipKind | undefined {
  const kinds = linkKindsSchema.safeParse(link.metadata).data;
  const fromBranchLane =
    normalizeBranchParticipationKind(link.branchParticipation) !== undefined ||
    hasSessionPrLinkKind(link.metadata) ||
    kinds?.linkKind === SessionArtifactLinkKind.SessionBranch ||
    kinds?.linkKinds?.includes(SessionArtifactLinkKind.SessionBranch) === true;
  return fromBranchLane ? participationProvenanceKind(link) : undefined;
}

export function classifySessionLinkKind(link: {
  linkType: string;
  branchParticipation?: string | null;
  metadata: unknown;
}): ProvenanceRelationshipKind {
  if (link.linkType === LinkType.Produces) {
    return ProvenanceRelationshipKind.Production;
  }
  const participation = participationForLink(link);
  if (participation !== undefined) {
    return PARTICIPATION_TO_KIND[participation];
  }
  const parsed = linkClassificationMetadataSchema.safeParse(link.metadata);
  if (!parsed.success) {
    return ProvenanceRelationshipKind.Reference;
  }
  const { relation, role, method, isPrimary } = parsed.data;
  if (relation !== undefined) {
    return RELATION_TO_KIND[relation];
  }
  const resolved = roleForLink(role, method, isPrimary ?? false);
  return resolved === undefined
    ? ProvenanceRelationshipKind.Reference
    : ROLE_TO_KIND[resolved];
}

export function sessionProvenanceLinkWhere(
  organizationId: string,
  artifactId: string | readonly string[],
  kinds: readonly ProvenanceRelationshipKind[]
): Prisma.ArtifactLinkWhereInput {
  const targetId =
    typeof artifactId === "string"
      ? artifactId
      : { in: [...new Set(artifactId)] };
  return {
    organizationId,
    targetId,
    linkType: { in: linkTypesForKinds(kinds) },
    source: {
      is: {
        organizationId,
        type: ArtifactType.Session,
        session: { isNot: null },
      },
    },
    target: { is: { organizationId } },
  };
}

export async function readLatestRelatedSessionContributionsForTargets(params: {
  organizationId: string;
  artifactIds: readonly string[];
  limit: number;
  sessionArtifactIds?: readonly string[];
  sessionSearch?: string;
}): Promise<TargetedSessionProvenancePage> {
  const { organizationId, artifactIds } = params;
  const targetIds = [...new Set(artifactIds)];
  const rowLimit = Math.max(1, params.limit);
  if (targetIds.length === 0) {
    return { contributions: [], totalByTarget: new Map() };
  }

  const rows = await withDb(
    (db) =>
      db.$queryRaw<TargetedSessionProvenancePageRow[]>`
      WITH ${classifiedSessionLinkCtes({
        organizationId,
        sessionArtifactIds: params.sessionArtifactIds,
        sessionSearch: params.sessionSearch,
        targetSql: Prisma.sql`al.target_id = ANY(${targetIds}::uuid[])`,
      })},
      latest_eligible_by_session AS (
        SELECT
          "targetId",
          "sessionArtifactId",
          kind,
          "occurredAt",
          ROW_NUMBER() OVER (
            PARTITION BY "targetId", "sessionArtifactId"
            ORDER BY "occurredAt" DESC, "createdAt" ASC, kind ASC
          ) AS session_rank
        FROM (
          SELECT classified."targetId",
            -- ISS-12817 (PLN-2251 M5): a session's copies are one logical session.
            COALESCE(logical.canonical_copy_id, classified."sessionArtifactId") AS "sessionArtifactId",
            classified.kind,
            classified."occurredAt",
            classified."createdAt"
          FROM classified_links classified
          LEFT JOIN session_detail logical
            ON logical.artifact_id = classified."sessionArtifactId"
          WHERE classified.kind IS NOT NULL
        ) logical_links
      ),
      ranked_targets AS (
        SELECT
          "targetId",
          "sessionArtifactId",
          kind,
          "occurredAt",
          COUNT(*) OVER (PARTITION BY "targetId") AS total,
          ROW_NUMBER() OVER (
            PARTITION BY "targetId"
            ORDER BY "occurredAt" DESC, "sessionArtifactId" ASC
          ) AS target_rank
        FROM latest_eligible_by_session
        WHERE session_rank = 1
      )
      SELECT
        "targetId",
        "sessionArtifactId",
        kind,
        "occurredAt",
        total
      FROM ranked_targets
      WHERE target_rank <= ${rowLimit}
      ORDER BY "targetId" ASC, target_rank ASC
    `
  );

  return targetedSessionProvenancePage(rows);
}

export function selectEligibleSessionIds(
  evidence: readonly SessionProvenanceEvidence[],
  eligibleKinds: readonly ProvenanceRelationshipKind[]
): string[] {
  const eligible = new Set<ProvenanceRelationshipKind>(eligibleKinds);
  const selected: string[] = [];
  const seen = new Set<string>();
  for (const row of evidence) {
    if (!eligible.has(row.kind) || seen.has(row.sessionArtifactId)) {
      continue;
    }
    seen.add(row.sessionArtifactId);
    selected.push(row.sessionArtifactId);
  }
  return selected;
}

export async function readSessionProvenanceEvidence(params: {
  organizationId: string;
  artifactId: string;
  kinds: readonly ProvenanceRelationshipKind[];
  agentComponentIds?: readonly string[];
}): Promise<SessionProvenanceContribution[]> {
  const { organizationId, artifactId, kinds, agentComponentIds = [] } = params;
  const evidence: SessionProvenanceContribution[] = [];

  if (linkTypesForKinds(kinds).length > 0) {
    const links = await withDb((db) =>
      db.artifactLink.findMany({
        where: sessionProvenanceLinkWhere(organizationId, artifactId, kinds),
        select: {
          sourceId: true,
          linkType: true,
          branchParticipation: true,
          metadata: true,
          lastContributedAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: "asc" },
      })
    );
    for (const link of links) {
      evidence.push({
        sessionArtifactId: link.sourceId,
        kind: classifySessionLinkKind(link),
        occurredAt: link.lastContributedAt ?? link.createdAt,
      });
    }
  }

  const wantsInvocation = kinds.includes(ProvenanceRelationshipKind.Invocation);
  if (!wantsInvocation || agentComponentIds.length === 0) {
    return evidence;
  }

  const componentIds = [...new Set(agentComponentIds)];
  if (componentIds.length > MAX_PROVENANCE_COMPONENT_IN_IDS) {
    throw new Error(
      `readSessionProvenanceEvidence: ${componentIds.length} agentComponentIds exceeds ${MAX_PROVENANCE_COMPONENT_IN_IDS}; chunk the call rather than reading a truncated provenance answer.`
    );
  }

  const invocations = await withDb((db) =>
    db.agentComponentSessionUsage.findMany({
      where: {
        agentComponentId: { in: componentIds },
        agentComponent: { is: { organizationId } },
        session: { is: { artifact: { is: { organizationId } } } },
      },
      select: {
        agentSessionId: true,
        lastInvokedAt: true,
        createdAt: true,
      },
    })
  );

  for (const usage of invocations) {
    evidence.push({
      sessionArtifactId: usage.agentSessionId,
      kind: ProvenanceRelationshipKind.Invocation,
      occurredAt: usage.lastInvokedAt ?? usage.createdAt,
    });
  }
  return evidence;
}

export async function listEligibleSessionArtifactIds(params: {
  organizationId: string;
  artifactId: string;
  kinds?: readonly ProvenanceRelationshipKind[];
  agentComponentIds?: readonly string[];
}): Promise<string[]> {
  const kinds = params.kinds ?? RELATED_SESSION_ELIGIBLE_KINDS;
  const evidence = await readSessionProvenanceEvidence({ ...params, kinds });
  return selectEligibleSessionIds(evidence, kinds);
}

export function selectLatestEligibleContributions(
  evidence: readonly SessionProvenanceContribution[],
  eligibleKinds: readonly ProvenanceRelationshipKind[]
): SessionProvenanceContribution[] {
  const eligible = new Set<ProvenanceRelationshipKind>(eligibleKinds);
  const latest = new Map<string, SessionProvenanceContribution>();
  for (const row of evidence) {
    if (!eligible.has(row.kind)) {
      continue;
    }
    const held = latest.get(row.sessionArtifactId);
    if (held === undefined || row.occurredAt > held.occurredAt) {
      latest.set(row.sessionArtifactId, row);
    }
  }
  return sortContributions([...latest.values()]);
}

export async function listEligibleSessionContributions(params: {
  organizationId: string;
  artifactId: string;
  kinds?: readonly ProvenanceRelationshipKind[];
  agentComponentIds?: readonly string[];
}): Promise<SessionProvenanceContribution[]> {
  const kinds = params.kinds ?? RELATED_SESSION_ELIGIBLE_KINDS;
  const evidence = await readSessionProvenanceEvidence({ ...params, kinds });
  return selectLatestEligibleContributions(evidence, kinds);
}

function sortContributions<T extends SessionProvenanceContribution>(
  contributions: T[]
): T[] {
  return contributions.sort((a, b) => {
    const byTime = b.occurredAt.getTime() - a.occurredAt.getTime();
    return byTime === 0
      ? a.sessionArtifactId.localeCompare(b.sessionArtifactId)
      : byTime;
  });
}

export type TargetedSessionProvenancePageRow = {
  targetId: string;
  sessionArtifactId: string;
  kind: ProvenanceRelationshipKind;
  occurredAt: Date;
  total: bigint | number;
};

function dbCountToNumber(count: bigint | number): number {
  return typeof count === "bigint" ? Number(count) : count;
}

export function relatedSessionSearchHaystack(): Prisma.Sql {
  return Prisma.sql`lower(COALESCE(session.name_override, source.name, '') || ' ' || COALESCE(source.slug, '') || ' ' || source.id::text)`;
}

export function targetedSessionProvenancePage(
  rows: readonly TargetedSessionProvenancePageRow[]
): TargetedSessionProvenancePage {
  return {
    contributions: rows.map((row) => ({
      targetId: row.targetId,
      sessionArtifactId: row.sessionArtifactId,
      kind: row.kind,
      occurredAt: row.occurredAt,
    })),
    totalByTarget: new Map(
      rows.map((row) => [row.targetId, dbCountToNumber(row.total)])
    ),
  };
}

export function classifiedSessionLinkCtes(input: {
  organizationId: string;
  sessionArtifactIds?: readonly string[];
  sessionSearch?: string;
  targetSql: Prisma.Sql;
}): Prisma.Sql {
  return Prisma.sql`candidate_links AS (
        SELECT
          al.target_id AS "targetId",
          al.source_id AS "sessionArtifactId",
          COALESCE(al.last_contributed_at, al.created_at) AS "occurredAt",
          al.created_at AS "createdAt",
          al.metadata,
          CASE
            WHEN al.branch_participation IN (
              ${BranchParticipationKind.Wrote},
              ${BranchParticipationKind.Reviewed}
            ) THEN al.branch_participation
            ELSE NULL
          END AS "statedBranchParticipation",
          (
            jsonb_typeof(al.metadata) = 'object'
            AND (
              NOT (al.metadata ? 'confidence')
              OR (
                jsonb_typeof(al.metadata->'confidence') = 'number'
                AND (al.metadata->>'confidence')::numeric >= 0
                AND (al.metadata->>'confidence')::numeric <= 1
              )
            )
            AND (
              NOT (al.metadata ? 'method')
              OR (
                jsonb_typeof(al.metadata->'method') = 'string'
                AND al.metadata->>'method' <> ''
              )
            )
            AND (
              NOT (al.metadata ? 'linkKind')
              OR al.metadata->>'linkKind' IN (
                ${SessionArtifactLinkKind.SessionPr},
                ${SessionArtifactLinkKind.SessionPrProse},
                ${SessionArtifactLinkKind.SessionBranch}
              )
            )
            AND (
              NOT (al.metadata ? 'linkKinds')
              OR jsonb_typeof(al.metadata->'linkKinds') = 'array'
            )
            AND (
              NOT (al.metadata ? 'repositoryFullName')
              OR (
                jsonb_typeof(al.metadata->'repositoryFullName') = 'string'
                AND al.metadata->>'repositoryFullName' <> ''
              )
            )
            AND (
              NOT (al.metadata ? 'prNumber')
              OR (
                jsonb_typeof(al.metadata->'prNumber') = 'number'
                AND al.metadata->>'prNumber' ~ '^[0-9]+$'
                AND (al.metadata->>'prNumber')::numeric > 0
              )
            )
            AND (
              NOT (al.metadata ? 'prRefs')
              OR jsonb_typeof(al.metadata->'prRefs') = 'array'
            )
            AND (
              NOT (al.metadata ? 'relationTypes')
              OR jsonb_typeof(al.metadata->'relationTypes') = 'array'
            )
            AND (
              NOT (al.metadata ? 'branchLifecycleEvents')
              OR jsonb_typeof(al.metadata->'branchLifecycleEvents') = 'array'
            )
          ) AS "sessionPrMetadataValid",
          (
            jsonb_typeof(al.metadata) = 'object'
            AND (
              NOT (al.metadata ? 'role')
              OR jsonb_typeof(al.metadata->'role') = 'string'
            )
            AND (
              NOT (al.metadata ? 'method')
              OR jsonb_typeof(al.metadata->'method') = 'string'
            )
            AND (
              NOT (al.metadata ? 'isPrimary')
              OR jsonb_typeof(al.metadata->'isPrimary') = 'boolean'
            )
          ) AS "classificationMetadataValid"
        FROM artifact_links al
        INNER JOIN artifacts source
          ON source.id = al.source_id
          AND source.organization_id = ${input.organizationId}::uuid
          AND source.type = ${ArtifactType.Session}::"ArtifactType"
        INNER JOIN session_detail session
          ON session.artifact_id = source.id
        INNER JOIN artifacts target
          ON target.id = al.target_id
          AND target.organization_id = ${input.organizationId}::uuid
        WHERE al.organization_id = ${input.organizationId}::uuid
          AND ${input.targetSql}
          AND (${input.sessionArtifactIds === undefined} OR al.source_id = ANY(${input.sessionArtifactIds ?? []}::uuid[]))
          AND (${input.sessionSearch === undefined} OR strpos(${relatedSessionSearchHaystack()}, lower(${input.sessionSearch ?? ""})) > 0)
          AND al.link_type = ${LinkType.RelatesTo}::"LinkType"
      ),
      classified_links AS (
        SELECT
          "targetId",
          "sessionArtifactId",
          "occurredAt",
          "createdAt",
          CASE
            WHEN "statedBranchParticipation" = ${BranchParticipationKind.Wrote}
              THEN ${ProvenanceRelationshipKind.Contribution}
            WHEN "statedBranchParticipation" = ${BranchParticipationKind.Reviewed}
              THEN ${ProvenanceRelationshipKind.Comment}
            WHEN "sessionPrMetadataValid"
              AND metadata->>'branchParticipation' = ${BranchParticipationKind.Wrote}
              THEN ${ProvenanceRelationshipKind.Contribution}
            WHEN "sessionPrMetadataValid"
              AND metadata->>'branchParticipation' = ${BranchParticipationKind.Reviewed}
              THEN ${ProvenanceRelationshipKind.Comment}
            WHEN "sessionPrMetadataValid"
              AND jsonb_typeof(metadata->'relationTypes') = 'array'
              AND (metadata->'relationTypes') ? ${SessionPrRelationType.Created}
              THEN ${ProvenanceRelationshipKind.Contribution}
            WHEN "sessionPrMetadataValid"
              AND jsonb_typeof(metadata->'relationTypes') = 'array'
              AND (metadata->'relationTypes') ? ${SessionPrRelationType.Reviewed}
              THEN ${ProvenanceRelationshipKind.Comment}
            WHEN "classificationMetadataValid"
              AND metadata->>'relation' IN (
              ${ArtifactRefRelation.Created},
              ${ArtifactRefRelation.Output}
            )
              THEN ${ProvenanceRelationshipKind.Contribution}
            WHEN "classificationMetadataValid"
              AND metadata->>'relation' = ${ArtifactRefRelation.Reviewed}
              THEN ${ProvenanceRelationshipKind.Comment}
            WHEN "sessionPrMetadataValid"
              AND (
                metadata->>'method' = ${ArtifactRefMethod.PrReviewFeedbackCommand}
              OR EXISTS (
                SELECT 1
                FROM jsonb_array_elements(
                  CASE
                    WHEN jsonb_typeof(metadata->'branchLifecycleEvents') = 'array'
                      THEN metadata->'branchLifecycleEvents'
                    ELSE '[]'::jsonb
                  END
                ) AS lifecycle_event
                WHERE lifecycle_event->>'kind' = ${BranchLifecycleBoundaryKind.ReviewFeedback}
              )
              )
              THEN ${ProvenanceRelationshipKind.Comment}
            ELSE NULL
          END AS kind
        FROM candidate_links
      )`;
}
