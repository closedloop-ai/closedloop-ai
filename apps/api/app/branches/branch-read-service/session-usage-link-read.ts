import { LinkType } from "@repo/api/src/types/artifact";
import { BranchParticipationKind } from "@repo/api/src/types/branch";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import { ArtifactType, Prisma, type PrismaClient } from "@repo/database";
import {
  SessionPrLinkAudience,
  sessionPrLinkKindWhere,
} from "@/lib/session-pr-links";

export type SessionUsageLinkReadClient = Pick<
  PrismaClient,
  "$queryRaw" | "artifactLink"
>;

export type SessionUsageLink = {
  targetId: string;
  sourceId: string;
  branchParticipation: string | null;
  branchParticipationMethod: string | null;
  branchParticipationObservedAt: Date | null;
  metadata: Prisma.JsonValue | null;
  source: {
    name: string;
    slug: string | null;
    status: string;
    session: {
      artifactId: string;
      externalSessionId: string;
      harness: string;
      sessionStartedAt: Date;
      sessionEndedAt: Date | null;
      lastActivityAt?: Date;
      awaitingInputSince?: Date | null;
      endsWithError?: boolean | null;
      estimatedCost: { toString(): string } | number | null;
      inputTokens: bigint | number;
      outputTokens: bigint | number;
      cacheReadTokens: bigint | number;
      cacheWriteTokens: bigint | number;
      turns: number | null;
      toolUseCount: number;
      componentInvocationCount: number;
      billingMode: string | null;
      canonicalCopyId?: string | null;
      hasCopies?: boolean;
      ownerUserId: string | null;
    } | null;
  };
};

export type LinkedSession = NonNullable<SessionUsageLink["source"]["session"]>;

export const SESSION_USAGE_BRANCH_ID_CHUNK_SIZE = 1000;

export const RAW_SESSION_USAGE_BRANCH_ID_THRESHOLD =
  SESSION_USAGE_BRANCH_ID_CHUNK_SIZE;

type RawSessionUsageLinkRow = RawLinkedSourceRow & {
  targetId: string;
  sourceId: string;
  branchParticipation: string | null;
  branchParticipationMethod: string | null;
  branchParticipationObservedAt: Date | null;
  metadata: Prisma.JsonValue | null;
};

type RawLinkedSourceRow = {
  sourceName: string;
  sourceSlug: string | null;
  sourceStatus: string;
  sessionArtifactId: string;
  externalSessionId: string;
  harness: string;
  sessionStartedAt: Date;
  sessionEndedAt: Date | null;
  lastActivityAt: Date;
  awaitingInputSince: Date | null;
  endsWithError: boolean | null;
  estimatedCost: { toString(): string } | number | null;
  inputTokens: bigint | number;
  outputTokens: bigint | number;
  cacheReadTokens: bigint | number;
  cacheWriteTokens: bigint | number;
  turns: number | null;
  toolUseCount: number;
  componentInvocationCount: number;
  billingMode: string | null;
  canonicalCopyId: string | null;
  hasCopies: boolean;
  userId: string | null;
};

export function sessionLinkWhere(
  organizationId: string,
  branchIds: string[],
  options: {
    includeReviewedIdentityEvidence?: boolean;
  } = {}
): Prisma.ArtifactLinkWhereInput {
  return {
    organizationId,
    targetId: { in: branchIds },
    linkType: LinkType.RelatesTo,
    AND: [
      { OR: sessionBranchUsageLinkKindWhere() },
      { OR: sessionBranchParticipationWhere(options) },
    ],
    source: {
      organizationId,
      type: ArtifactType.SESSION,
      session: { isNot: null },
    },
    target: {
      organizationId,
      type: ArtifactType.BRANCH,
    },
  };
}

export function sessionBranchUsageLinkKindWhere(): Prisma.ArtifactLinkWhereInput[] {
  return [
    sessionPrLinkKindWhere(SessionPrLinkAudience.Metric),
    {
      metadata: {
        path: ["linkKind"],
        equals: SessionArtifactLinkKind.SessionBranch,
      },
    },
  ];
}

export function sessionBranchParticipationWhere(
  options: { includeReviewedIdentityEvidence?: boolean } = {}
): Prisma.ArtifactLinkWhereInput[] {
  const legacyOrWritten: Prisma.ArtifactLinkWhereInput[] = [
    { branchParticipation: BranchParticipationKind.Wrote },
    { branchParticipation: null },
  ];
  if (!options.includeReviewedIdentityEvidence) {
    return legacyOrWritten;
  }
  return [
    ...legacyOrWritten,
    { branchParticipation: BranchParticipationKind.Reviewed },
  ];
}

export async function readSessionUsageLinks(
  db: SessionUsageLinkReadClient,
  organizationId: string,
  branchIds: string[],
  options: {
    includeReviewedIdentityEvidence: boolean;
  }
): Promise<SessionUsageLink[]> {
  if (branchIds.length < RAW_SESSION_USAGE_BRANCH_ID_THRESHOLD) {
    return readSessionUsageLinksWithPrisma(db, organizationId, branchIds, {
      includeReviewedIdentityEvidence: options.includeReviewedIdentityEvidence,
    });
  }
  const rows = await db.$queryRaw<RawSessionUsageLinkRow[]>(Prisma.sql`
    SELECT
      al.target_id AS "targetId",
      al.source_id AS "sourceId",
      al.branch_participation AS "branchParticipation",
      al.branch_participation_method AS "branchParticipationMethod",
      al.branch_participation_observed_at AS "branchParticipationObservedAt",
      al.metadata AS metadata,
      ${LINKED_SOURCE_COLUMNS}
    FROM artifact_links al
    INNER JOIN artifacts source
      ON source.id = al.source_id
      AND source.organization_id = ${organizationId}::uuid
      AND source.type = ${ArtifactType.SESSION}::"ArtifactType"
    INNER JOIN session_detail session
      ON session.artifact_id = source.id
    INNER JOIN artifacts target
      ON target.id = al.target_id
      AND target.organization_id = ${organizationId}::uuid
      AND target.type = ${ArtifactType.BRANCH}::"ArtifactType"
    WHERE al.organization_id = ${organizationId}::uuid
      AND al.target_id IN (${Prisma.join(branchIds)})
      AND al.link_type = ${LinkType.RelatesTo}::"LinkType"
      AND (
        al.metadata->>'linkKind' = ${SessionArtifactLinkKind.SessionPr}
        OR al.metadata->>'linkKind' = ${SessionArtifactLinkKind.SessionBranch}
        OR al.metadata->'linkKinds' ? ${SessionArtifactLinkKind.SessionPrSet}
      )
      AND ${branchParticipationSql(options.includeReviewedIdentityEvidence)}
    ORDER BY al.target_id ASC, al.source_id ASC, al.id ASC
  `);
  return rows.map(sessionUsageLinkFromRawRow);
}

async function readSessionUsageLinksWithPrisma(
  db: SessionUsageLinkReadClient,
  organizationId: string,
  branchIds: string[],
  options: {
    includeReviewedIdentityEvidence: boolean;
  }
): Promise<SessionUsageLink[]> {
  const links = await db.artifactLink.findMany({
    where: sessionLinkWhere(organizationId, branchIds, {
      includeReviewedIdentityEvidence: options.includeReviewedIdentityEvidence,
    }),
    // ISS-15067: the raw path's total order, so the two paths agree.
    orderBy: [{ targetId: "asc" }, { sourceId: "asc" }, { id: "asc" }],
    select: {
      targetId: true,
      sourceId: true,
      branchParticipation: true,
      branchParticipationMethod: true,
      branchParticipationObservedAt: true,
      metadata: true,
      source: {
        select: {
          name: true,
          slug: true,
          status: true,
          assigneeId: true,
          session: {
            select: {
              artifactId: true,
              externalSessionId: true,
              harness: true,
              sessionStartedAt: true,
              sessionEndedAt: true,
              lastActivityAt: true,
              mergedLastActivityAt: true,
              awaitingInputSince: true,
              endsWithError: true,
              estimatedCost: true,
              inputTokens: true,
              outputTokens: true,
              cacheReadTokens: true,
              cacheWriteTokens: true,
              turns: true,
              toolUseCount: true,
              componentInvocationCount: true,
              billingMode: true,
              canonicalCopyId: true,
              copies: { select: { artifactId: true }, take: 1 },
            },
          },
        },
      },
    },
  });
  return links.map(
    ({ source: { assigneeId, session, ...source }, ...link }) => ({
      ...link,
      source: {
        ...source,
        session: session ? toLinkedSession(session, assigneeId) : null,
      },
    })
  );
}

function sessionUsageLinkFromRawRow(
  row: RawSessionUsageLinkRow
): SessionUsageLink {
  return {
    targetId: row.targetId,
    sourceId: row.sourceId,
    branchParticipation: row.branchParticipation,
    branchParticipationMethod: row.branchParticipationMethod,
    branchParticipationObservedAt: row.branchParticipationObservedAt,
    metadata: row.metadata,
    source: linkedSourceFromRawRow(row),
  };
}

function branchParticipationSql(
  includeReviewedIdentityEvidence: boolean
): Prisma.Sql {
  const values = includeReviewedIdentityEvidence
    ? [BranchParticipationKind.Wrote, BranchParticipationKind.Reviewed]
    : [BranchParticipationKind.Wrote];
  return Prisma.sql`(
    al.branch_participation IS NULL
    OR al.branch_participation IN (${Prisma.join(values)})
  )`;
}

function toLinkedSession<
  T extends {
    lastActivityAt: Date;
    mergedLastActivityAt: Date | null;
    copies: { artifactId: string }[];
  },
>(
  { mergedLastActivityAt, copies = [], ...session }: T,
  ownerUserId: string | null
) {
  return {
    ...session,
    lastActivityAt: mergedLastActivityAt ?? session.lastActivityAt,
    hasCopies: copies.length > 0,
    ownerUserId,
  };
}

export async function readLinkedSessionSources(
  db: SessionUsageLinkReadClient,
  organizationId: string,
  sessionIds: readonly string[]
): Promise<Map<string, SessionUsageLink["source"]>> {
  const ids = [...new Set(sessionIds)];
  const sources = new Map<string, SessionUsageLink["source"]>();
  for (
    let start = 0;
    start < ids.length;
    start += SESSION_USAGE_BRANCH_ID_CHUNK_SIZE
  ) {
    const chunk = ids.slice(start, start + SESSION_USAGE_BRANCH_ID_CHUNK_SIZE);
    const rows = await db.$queryRaw<RawLinkedSourceRow[]>(Prisma.sql`
      SELECT ${LINKED_SOURCE_COLUMNS}
      FROM artifacts source
      INNER JOIN session_detail session
        ON session.artifact_id = source.id
      WHERE source.organization_id = ${organizationId}::uuid
        AND source.type = ${ArtifactType.SESSION}::"ArtifactType"
        AND source.id = ANY(${chunk}::uuid[])
    `);
    for (const row of rows) {
      sources.set(row.sessionArtifactId, linkedSourceFromRawRow(row));
    }
  }
  return sources;
}

function linkedSourceFromRawRow(
  row: RawLinkedSourceRow
): SessionUsageLink["source"] {
  return {
    name: row.sourceName,
    slug: row.sourceSlug,
    status: row.sourceStatus,
    session: {
      artifactId: row.sessionArtifactId,
      externalSessionId: row.externalSessionId,
      harness: row.harness,
      sessionStartedAt: row.sessionStartedAt,
      sessionEndedAt: row.sessionEndedAt,
      lastActivityAt: row.lastActivityAt,
      awaitingInputSince: row.awaitingInputSince,
      endsWithError: row.endsWithError,
      estimatedCost: row.estimatedCost,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      cacheReadTokens: row.cacheReadTokens,
      cacheWriteTokens: row.cacheWriteTokens,
      turns: row.turns,
      toolUseCount: row.toolUseCount,
      componentInvocationCount: row.componentInvocationCount,
      billingMode: row.billingMode,
      canonicalCopyId: row.canonicalCopyId,
      hasCopies: row.hasCopies,
      ownerUserId: row.userId,
    },
  };
}

const LINKED_SOURCE_COLUMNS = Prisma.sql`
    source.name AS "sourceName",
    source.slug AS "sourceSlug",
    source.status AS "sourceStatus",
    session.artifact_id AS "sessionArtifactId",
    session.external_session_id AS "externalSessionId",
    session.harness AS harness,
    session.session_started_at AS "sessionStartedAt",
    session.session_ended_at AS "sessionEndedAt",
    COALESCE(session.merged_last_activity_at, session.last_activity_at) AS "lastActivityAt",
    session.awaiting_input_since AS "awaitingInputSince",
    session.ends_with_error AS "endsWithError",
    session.estimated_cost AS "estimatedCost",
    session.input_tokens AS "inputTokens",
    session.output_tokens AS "outputTokens",
    session.cache_read_tokens AS "cacheReadTokens",
    session.cache_write_tokens AS "cacheWriteTokens",
    session.turns AS turns,
    session.tool_use_count AS "toolUseCount",
    session.component_invocation_count AS "componentInvocationCount",
    session.billing_mode AS "billingMode",
    session.canonical_copy_id AS "canonicalCopyId",
    EXISTS (
      SELECT 1 FROM session_detail AS copy
      WHERE copy.canonical_copy_id = session.artifact_id
    ) AS "hasCopies",
    source.assignee_id AS "userId"`;
