import { Prisma, withDb } from "@repo/database";
import type { LimitFunction } from "p-limit";
import { createDbFanoutLimiter } from "./db-fanout";
import { readInIdChunks } from "./session-pr-links-chunking";
import { metricSessionPrLinkSql } from "./session-pr-links-sql";

export type AttributionSessionRecords = {
  fromSql: Prisma.Sql;
  whereSql: Prisma.Sql;
};

const attributionPrDetailSelect = {
  number: true,
  title: true,
  lastVerifiedAt: true,
  repositoryFullName: true,
  repository: {
    select: {
      fullName: true,
    },
  },
} satisfies Prisma.PullRequestDetailSelect;

const attributionLinkTargetSelect = {
  organizationId: true,
  branch: {
    select: {
      branchName: true,
      repository: {
        select: {
          fullName: true,
        },
      },
      currentPullRequestDetail: {
        select: attributionPrDetailSelect,
      },
    },
  },
  pullRequestDetails: {
    select: attributionPrDetailSelect,
  },
} satisfies Prisma.ArtifactSelect;

type AttributionSessionRow = {
  artifactId: string;
  inputTokens: bigint;
  outputTokens: bigint;
  cacheReadTokens: bigint;
  cacheWriteTokens: bigint;
  estimatedCost: Prisma.Decimal | null;
  artifact: { organizationId: string };
};

type AttributionSessionSqlRow = Omit<AttributionSessionRow, "artifact"> & {
  organizationId: string;
};

type AttributionLinkTarget = Prisma.ArtifactGetPayload<{
  select: typeof attributionLinkTargetSelect;
}>;

export type AttributionLensLink = {
  metadata: Prisma.JsonValue | null;
  targetId: string;
  target: AttributionLinkTarget;
};

export type AttributionLensRecord = Omit<AttributionSessionRow, "artifact"> & {
  artifact: {
    organizationId: string;
    sourceLinks: AttributionLensLink[];
  };
};

export function readSessionAttributionRecords(
  organizationId: string,
  records: AttributionSessionRecords,
  limiter: LimitFunction = createDbFanoutLimiter()
): Promise<AttributionLensRecord[]> {
  return withDb(async (db) => {
    const links = await limiter(() =>
      db.$queryRaw<
        { sourceId: string; targetId: string; metadata: Prisma.JsonValue }[]
      >(Prisma.sql`
        SELECT al.source_id AS "sourceId", al.target_id AS "targetId", al.metadata
        FROM artifact_links al
        WHERE al.organization_id = ${organizationId}::uuid
          AND ${metricSessionPrLinkSql(Prisma.sql`al`)}
          AND al.source_id IN (${recordIdsSql(records)})
        ORDER BY al.created_at ASC, al.id ASC
      `)
    );
    if (links.length === 0) {
      return [];
    }

    const sessionIds = [...new Set(links.map((link) => link.sourceId))];
    const sessionRows = await limiter(() =>
      db.$queryRaw<AttributionSessionSqlRow[]>(Prisma.sql`
        SELECT
          sd.artifact_id AS "artifactId",
          sd.input_tokens AS "inputTokens",
          sd.output_tokens AS "outputTokens",
          sd.cache_read_tokens AS "cacheReadTokens",
          sd.cache_write_tokens AS "cacheWriteTokens",
          sd.estimated_cost AS "estimatedCost",
          a.organization_id AS "organizationId"
        FROM session_detail sd
        JOIN artifacts a ON a.id = sd.artifact_id
        WHERE sd.artifact_id = ANY(${sessionIds}::uuid[])
          AND sd.organization_id = ${organizationId}::uuid
          AND a.organization_id = ${organizationId}::uuid
        ORDER BY sd.artifact_id ASC
      `)
    );
    const sessions = sessionRows.map(
      ({ organizationId: sessionOrganizationId, ...scalars }) => ({
        ...scalars,
        artifact: { organizationId: sessionOrganizationId },
      })
    );

    const targetIds = [...new Set(links.map((link) => link.targetId))];
    const targets = await readInIdChunks(
      targetIds,
      (chunk) =>
        db.artifact.findMany({
          where: { organizationId, id: { in: chunk } },
          select: { id: true, ...attributionLinkTargetSelect },
        }),
      limiter
    );

    return toAttributionLensRecords(links, sessions, targets);
  });
}

function toAttributionLensRecords(
  links: readonly {
    sourceId: string;
    targetId: string;
    metadata: Prisma.JsonValue | null;
  }[],
  sessions: readonly AttributionSessionRow[],
  targets: readonly (AttributionLinkTarget & { id: string })[]
): AttributionLensRecord[] {
  const targetById = new Map(targets.map(({ id, ...target }) => [id, target]));
  const linksBySessionId = new Map<string, AttributionLensLink[]>();
  for (const link of links) {
    const target = targetById.get(link.targetId);
    if (!target) {
      continue;
    }
    const sourceLinks = linksBySessionId.get(link.sourceId);
    const entry = {
      metadata: link.metadata,
      targetId: link.targetId,
      target,
    };
    if (sourceLinks) {
      sourceLinks.push(entry);
    } else {
      linksBySessionId.set(link.sourceId, [entry]);
    }
  }

  return sessions.map(({ artifact, ...scalars }) => ({
    ...scalars,
    artifact: {
      organizationId: artifact.organizationId,
      sourceLinks: linksBySessionId.get(scalars.artifactId) ?? [],
    },
  }));
}

export function readSessionAttributionBranchIds(
  organizationId: string,
  records: AttributionSessionRecords,
  limiter: LimitFunction = createDbFanoutLimiter()
): Promise<string[]> {
  return limiter(async () => {
    const branches = await withDb((db) =>
      db.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT DISTINCT al.target_id AS id
        FROM artifact_links al
        JOIN artifacts sa ON sa.id = al.source_id
        JOIN artifacts t ON t.id = al.target_id
        JOIN branch_detail b ON b.artifact_id = al.target_id
        WHERE al.organization_id = ${organizationId}::uuid
          AND sa.organization_id = ${organizationId}::uuid
          AND t.organization_id = ${organizationId}::uuid
          AND b.organization_id = ${organizationId}::uuid
          AND ${metricSessionPrLinkSql(Prisma.sql`al`)}
          AND al.source_id IN (${recordIdsSql(records)})
      `)
    );
    return branches.map((branch) => branch.id);
  });
}

function recordIdsSql(records: AttributionSessionRecords): Prisma.Sql {
  return Prisma.sql`SELECT sd.artifact_id FROM ${records.fromSql} WHERE ${records.whereSql}`;
}
