import { Prisma, withDb } from "@repo/database";
import type { LimitFunction } from "p-limit";
import { readInIdChunks } from "@/lib/session-pr-links-chunking";
import { ownedTokenEventSql } from "./attribution/session-allocation-owned-usage";

export type LogicalSessionExtraUsage = {
  inputTokens: bigint;
  outputTokens: bigint;
  cacheReadTokens: bigint;
  cacheWriteTokens: bigint;
  estimatedCost: Prisma.Decimal;
};

export type LogicalSessionUsageFields = {
  inputTokens: bigint;
  outputTokens: bigint;
  cacheReadTokens: bigint;
  cacheWriteTokens: bigint;
  estimatedCost: Prisma.Decimal | null;
};

export async function readLogicalSessionExtraUsage(
  organizationId: string,
  canonicalIds: readonly string[],
  limiter?: LimitFunction,
  signal?: AbortSignal
): Promise<Map<string, LogicalSessionExtraUsage>> {
  const ids = [...new Set(canonicalIds)];
  if (ids.length === 0) {
    return new Map();
  }
  const rows = await readInIdChunks(
    ids,
    (chunk) => {
      signal?.throwIfAborted();
      return withDb((db) =>
        db.$queryRaw<LogicalSessionExtraUsageRow[]>(
          logicalSessionExtraUsageSql(organizationId, chunk)
        )
      );
    },
    limiter
  );
  return new Map(
    rows.map((row) => [row.canonicalId, toLogicalSessionExtraUsage(row)])
  );
}

export function withLogicalSessionUsage<T extends LogicalSessionUsageFields>(
  record: T,
  extra: LogicalSessionExtraUsage | undefined
): T {
  if (extra === undefined) {
    return record;
  }
  return {
    ...record,
    inputTokens: record.inputTokens + extra.inputTokens,
    outputTokens: record.outputTokens + extra.outputTokens,
    cacheReadTokens: record.cacheReadTokens + extra.cacheReadTokens,
    cacheWriteTokens: record.cacheWriteTokens + extra.cacheWriteTokens,
    estimatedCost:
      record.estimatedCost === null
        ? null
        : record.estimatedCost.plus(extra.estimatedCost),
  };
}

export async function withLogicalSessionUsageForRecords<
  T extends LogicalSessionUsageFields & { artifactId: string },
>(organizationId: string, records: readonly T[]): Promise<T[]> {
  const extraById = await readLogicalSessionExtraUsage(
    organizationId,
    records.map((record) => record.artifactId)
  );
  return records.map((record) =>
    withLogicalSessionUsage(record, extraById.get(record.artifactId))
  );
}

export function logicalSessionExtraCostSql(organizationId: string): Prisma.Sql {
  return Prisma.sql`COALESCE((
    SELECT SUM(event.estimated_cost)
    ${extraUsageEventsSql(organizationId, Prisma.sql`copy.canonical_copy_id = sd.artifact_id`)}
  ), 0)`;
}

function extraUsageEventsSql(
  organizationId: string,
  copyPredicate: Prisma.Sql
): Prisma.Sql {
  return Prisma.sql`FROM session_detail AS copy
    JOIN artifacts AS copy_artifact ON copy_artifact.id = copy.artifact_id
    JOIN agent_session_token_events AS event
      ON event.agent_session_id = copy.artifact_id
    WHERE ${copyPredicate}
      AND copy.organization_id = ${organizationId}::uuid
      AND ${ownedTokenEventSql(organizationId, {
        record: Prisma.sql`copy`,
        recordArtifact: Prisma.sql`copy_artifact`,
        event: Prisma.sql`event`,
      })}`;
}

export function logicalSessionExtraUsageSql(
  organizationId: string,
  canonicalIds: readonly string[],
  eventWindow: { startDate?: Date; endDate?: Date } = {}
): Prisma.Sql {
  return Prisma.sql`
    SELECT copy.canonical_copy_id AS "canonicalId",
           COALESCE(SUM(event.input_tokens), 0)::bigint AS "inputTokens",
           COALESCE(SUM(event.output_tokens), 0)::bigint AS "outputTokens",
           COALESCE(SUM(event.cache_read_tokens), 0)::bigint AS "cacheReadTokens",
           COALESCE(SUM(event.cache_write_tokens), 0)::bigint AS "cacheWriteTokens",
           COALESCE(SUM(event.estimated_cost), 0) AS "estimatedCost",
           COUNT(event.estimated_cost)::int AS "pricedEventCount"
    ${extraUsageEventsSql(
      organizationId,
      Prisma.sql`copy.canonical_copy_id = ANY(${canonicalIds}::uuid[])
        ${eventWindow.startDate ? Prisma.sql`AND event.event_created_at >= ${eventWindow.startDate}` : Prisma.empty}
        ${eventWindow.endDate ? Prisma.sql`AND event.event_created_at <= ${eventWindow.endDate}` : Prisma.empty}`
    )}
    GROUP BY copy.canonical_copy_id
  `;
}

export type LogicalSessionExtraUsageRow = {
  canonicalId: string;
  inputTokens: bigint | number;
  outputTokens: bigint | number;
  cacheReadTokens: bigint | number;
  cacheWriteTokens: bigint | number;
  estimatedCost: Prisma.Decimal | number | string;
  pricedEventCount: number;
};

export function toLogicalSessionExtraUsage(
  row: LogicalSessionExtraUsageRow
): LogicalSessionExtraUsage {
  return {
    inputTokens: BigInt(row.inputTokens),
    outputTokens: BigInt(row.outputTokens),
    cacheReadTokens: BigInt(row.cacheReadTokens),
    cacheWriteTokens: BigInt(row.cacheWriteTokens),
    estimatedCost: new Prisma.Decimal(row.estimatedCost),
  };
}
