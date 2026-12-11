import { Prisma, withDb } from "@repo/database";
import type { TokenTotals } from "@/app/insights/token-derivations";
import { runDailyBucketedQuery } from "../lib/daily-buckets";
import type { ModelUsageDayRow } from "./model-series";
import {
  type InsightsScopeContext,
  sessionScope,
  sessionScopeSql,
} from "./scope";

function tokenUsageScope(
  ctx: InsightsScopeContext,
  start: Date,
  end: Date
): Prisma.AgentSessionTokenUsageWhereInput {
  return {
    session: {
      ...sessionScope(ctx),
      sessionStartedAt: { gte: start, lte: end },
    },
  };
}

export async function fetchTokenTotals(
  ctx: InsightsScopeContext,
  start: Date,
  end: Date
): Promise<TokenTotals> {
  const { _sum } = await withDb((db) =>
    db.agentSessionTokenUsage.aggregate({
      where: tokenUsageScope(ctx, start, end),
      _sum: {
        inputTokens: true,
        outputTokens: true,
        cacheReadTokens: true,
        cacheWriteTokens: true,
      },
    })
  );
  return {
    inputTokens: Number(_sum.inputTokens ?? 0),
    outputTokens: Number(_sum.outputTokens ?? 0),
    cacheReadTokens: Number(_sum.cacheReadTokens ?? 0),
    cacheWriteTokens: Number(_sum.cacheWriteTokens ?? 0),
  };
}

export async function fetchModelUsageRows(
  ctx: InsightsScopeContext,
  trendStart: Date,
  end: Date,
  timeZone?: string
): Promise<{ rows: ModelUsageDayRow[]; bucketZone: string }> {
  const runQuery = (zone: string | undefined) =>
    withDb((db) =>
      db.$queryRaw<
        { day: string; model: string; cost: number; tokens: number }[]
      >(
        Prisma.sql`
          SELECT
            to_char(
              date_trunc(
                'day',
                (s.session_started_at AT TIME ZONE 'UTC') AT TIME ZONE ${zone ?? "UTC"}
              ),
              'YYYY-MM-DD'
            ) AS day,
            tu.model AS model,
            SUM(tu.estimated_cost)::float8 AS cost,
            -- FEA-3497: total token volume for the dollar/count usage toggle.
            -- Sums input + output + cache read/write so the usage view reflects
            -- real work done (cache-heavy harnesses move huge volume cheaply).
            -- float8 keeps the driver yielding plain numbers, matching cost.
            SUM(
              tu.input_tokens + tu.output_tokens
              + tu.cache_read_tokens + tu.cache_write_tokens
            )::float8 AS tokens
          FROM agent_session_token_usage tu
          JOIN session_detail s ON s.artifact_id = tu.agent_session_id
          JOIN artifacts a ON a.id = s.artifact_id
          WHERE s.session_started_at >= ${trendStart}
            AND s.session_started_at <= ${end}
            AND (${sessionScopeSql(ctx)})
          GROUP BY day, tu.model
          -- ISS-8052: the emitted row order is USER-VISIBLE. stackModelSeries
          -- inserts these rows into a plain object in arrival order and
          -- JSON.stringify preserves insertion order, so an unordered GROUP BY
          -- serializes the same numbers under a different key order whenever the
          -- planner switches between a sorted aggregate and a HashAggregate.
          -- Order by the grouping keys so the bytes are a property of the data.
          ORDER BY day, tu.model
        `
      )
    );

  const { rows: raw, bucketedZone } = await runDailyBucketedQuery(
    timeZone,
    runQuery
  );
  const bucketZone = bucketedZone ?? "UTC";

  return {
    bucketZone,
    rows: raw.map((row) => ({
      day: row.day,
      model: row.model,
      cost: Number(row.cost),
      tokens: Number(row.tokens),
    })),
  };
}
