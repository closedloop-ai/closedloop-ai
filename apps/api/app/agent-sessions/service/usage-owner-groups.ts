import { Prisma, withDb } from "@repo/database";
import type { LimitFunction } from "p-limit";
import type { SessionSummaryCohort } from "./session-summary-cohort";

export async function readUsageGroupsByAssignee(
  cohort: SessionSummaryCohort,
  limiter: LimitFunction
) {
  const rows = await limiter(() =>
    withDb((db) =>
      db.$queryRaw<UsageOwnerSumsRow[]>(sessionOwnerSumsSql(cohort))
    )
  );
  return rows.map((row) => ({
    userId: row.assigneeId,
    _count: { _all: row.sessionCount },
    _sum: {
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      cacheReadTokens: row.cacheReadTokens,
      cacheWriteTokens: row.cacheWriteTokens,
      estimatedCost: row.estimatedCost,
    },
  }));
}

function sessionOwnerSumsSql(cohort: SessionSummaryCohort): Prisma.Sql {
  return Prisma.sql`
    SELECT a.assignee_id::text AS "assigneeId",
           count(*)::int AS "sessionCount",
           sum(sd.input_tokens) AS "inputTokens",
           sum(sd.output_tokens) AS "outputTokens",
           sum(sd.cache_read_tokens) AS "cacheReadTokens",
           sum(sd.cache_write_tokens) AS "cacheWriteTokens",
           sum(sd.estimated_cost) AS "estimatedCost"
      FROM ${cohort.fromSql}
     WHERE ${cohort.whereSql}
       AND a.assignee_id IS NOT NULL
     GROUP BY a.assignee_id
  `;
}

type UsageOwnerSumsRow = {
  assigneeId: string;
  sessionCount: number;
  inputTokens: Prisma.Decimal | null;
  outputTokens: Prisma.Decimal | null;
  cacheReadTokens: Prisma.Decimal | null;
  cacheWriteTokens: Prisma.Decimal | null;
  estimatedCost: Prisma.Decimal | null;
};
