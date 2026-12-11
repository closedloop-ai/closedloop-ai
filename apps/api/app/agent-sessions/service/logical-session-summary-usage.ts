import { Prisma, withDb } from "@repo/database";
import type { LimitFunction } from "p-limit";
import { createDbFanoutLimiter } from "@/lib/db-fanout";
import {
  type LogicalSessionExtraUsage,
  readLogicalSessionExtraUsage,
} from "./logical-session-usage";
import type { SessionSummaryCohort } from "./session-summary-cohort";
import type { SessionCostGroupRow } from "./usage-cost-split";

export type PopulationExtraUsage = LogicalSessionExtraUsage & {
  billingMode: string | null;
  harness: string;
  repositoryFullName: string | null;
  assigneeId: string | null;
  priced: boolean;
};

export async function readPopulationExtraUsage(
  organizationId: string,
  cohort: SessionSummaryCohort,
  limiter: LimitFunction = createDbFanoutLimiter(),
  signal?: AbortSignal
): Promise<PopulationExtraUsage[]> {
  const canonicals = await limiter(() =>
    withDb((db) =>
      db.$queryRaw<MergedCanonicalRow[]>(Prisma.sql`
        SELECT sd.artifact_id::text AS "artifactId",
               sd.billing_mode AS "billingMode",
               sd.harness AS "harness",
               sd.repository_full_name AS "repositoryFullName",
               a.assignee_id::text AS "assigneeId",
               (sd.estimated_cost IS NOT NULL) AS "priced"
          FROM ${cohort.fromSql}
         WHERE ${cohort.whereSql}
           AND EXISTS (
             SELECT 1 FROM session_detail AS copy
              WHERE copy.canonical_copy_id = sd.artifact_id
           )
      `)
    )
  );
  const extraById = await readLogicalSessionExtraUsage(
    organizationId,
    canonicals.map((canonical) => canonical.artifactId),
    limiter,
    signal
  );
  return canonicals.flatMap(({ artifactId, ...canonical }) => {
    const extra = extraById.get(artifactId);
    return extra ? [{ ...extra, ...canonical }] : [];
  });
}

type MergedCanonicalRow = Omit<
  PopulationExtraUsage,
  keyof LogicalSessionExtraUsage
> & { artifactId: string };

type UsageSums = {
  inputTokens?: TokenSum;
  outputTokens?: TokenSum;
  cacheReadTokens?: TokenSum;
  cacheWriteTokens?: TokenSum;
  estimatedCost?: Prisma.Decimal | null;
};

export function addPopulationExtraToSums<T extends UsageSums>(
  sums: T,
  extras: readonly PopulationExtraUsage[]
): T {
  if (extras.length === 0) {
    return sums;
  }
  const total = { ...sums };
  for (const extra of extras) {
    if ("inputTokens" in total) {
      total.inputTokens = plusTokens(total.inputTokens, extra.inputTokens);
    }
    if ("outputTokens" in total) {
      total.outputTokens = plusTokens(total.outputTokens, extra.outputTokens);
    }
    if ("cacheReadTokens" in total) {
      total.cacheReadTokens = plusTokens(
        total.cacheReadTokens,
        extra.cacheReadTokens
      );
    }
    if ("cacheWriteTokens" in total) {
      total.cacheWriteTokens = plusTokens(
        total.cacheWriteTokens,
        extra.cacheWriteTokens
      );
    }
    if (extra.priced && total.estimatedCost) {
      total.estimatedCost = total.estimatedCost.plus(extra.estimatedCost);
    }
  }
  return total;
}

export function addPopulationExtraToLedgers(
  groups: readonly SessionCostGroupRow[],
  extras: readonly PopulationExtraUsage[]
): SessionCostGroupRow[] {
  const merged = groups.map((group) => ({
    ...group,
    _sum: { ...group._sum },
  }));
  for (const extra of extras) {
    if (!extra.priced) {
      continue;
    }
    const group = merged.find(
      (candidate) => candidate.billingMode === extra.billingMode
    );
    if (group && group._sum.estimatedCost !== null) {
      group._sum.estimatedCost = new Prisma.Decimal(
        group._sum.estimatedCost
      ).plus(extra.estimatedCost);
    }
  }
  return merged;
}

export function addPopulationExtraToGroups<G extends { _sum: UsageSums }>(
  groups: readonly G[],
  extras: readonly PopulationExtraUsage[],
  inGroup: (group: G, extra: PopulationExtraUsage) => boolean
): G[] {
  return groups.map((group) => ({
    ...group,
    _sum: addPopulationExtraToSums(
      group._sum,
      extras.filter((extra) => inGroup(group, extra))
    ),
  }));
}

type TokenSum = bigint | Prisma.Decimal | null;

function plusTokens(current: TokenSum | undefined, extra: bigint): TokenSum {
  if (current === null || current === undefined) {
    return extra;
  }
  return typeof current === "bigint"
    ? current + extra
    : current.plus(extra.toString());
}
