import type {
  TimeSeries,
  TimeSeriesSeries,
} from "@repo/api/src/types/insights";
import { Prisma, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { eachDayKey, runDailyBucketedQuery } from "../lib/daily-buckets";
import { type InsightsScopeContext, sessionScopeSql } from "./scope";

type FrustrationDayRow = {
  day: string;
  total: number;
  sessions: number;
  orgDayMax: number;
};

async function fetchFrustrationTrend(
  ctx: InsightsScopeContext,
  trendStart: Date,
  end: Date
): Promise<TimeSeries | undefined> {
  const runQuery = (timeZone: string | undefined) => {
    const dayExpr = timeZone
      ? Prisma.sql`date_trunc('day', (s.session_started_at AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone})`
      : Prisma.sql`date_trunc('day', s.session_started_at)`;
    return withDb((db) =>
      db.$queryRaw<FrustrationDayRow[]>(
        Prisma.sql`
          SELECT
            to_char(${dayExpr}, 'YYYY-MM-DD') AS day,
            SUM(s.frustration_raw) FILTER (WHERE ${sessionScopeSql(ctx)})::float8 AS total,
            COUNT(*) FILTER (WHERE ${sessionScopeSql(ctx)})::int AS sessions,
            MAX(s.frustration_raw)::float8 AS "orgDayMax"
          FROM session_detail s
          JOIN artifacts a ON a.id = s.artifact_id
          WHERE s.session_started_at >= ${trendStart}
            AND s.session_started_at <= ${end}
            AND s.frustration_raw IS NOT NULL
            AND a.organization_id = ${ctx.organizationId}::uuid
          GROUP BY day
        `
      )
    );
  };

  const { rows, bucketedZone } = await runDailyBucketedQuery(
    ctx.timeZone,
    runQuery
  );
  let populationMax = 0;
  const meanByDay = new Map<string, number>();
  for (const row of rows) {
    const dayMax = Number(row.orgDayMax);
    if (dayMax > populationMax) {
      populationMax = dayMax;
    }
    const sessions = Number(row.sessions);
    if (sessions <= 0) {
      continue;
    }
    meanByDay.set(row.day, Number(row.total) / sessions);
  }
  if (populationMax <= 0 || meanByDay.size === 0) {
    return;
  }
  const series: TimeSeriesSeries = {
    key: "frustration",
    label: "Frustration",
  };
  const points = eachDayKey(trendStart, end, bucketedZone).map((date) => {
    const mean = meanByDay.get(date);
    const normalized =
      mean === undefined ? null : Math.round((mean / populationMax) * 100);
    return { date, values: { [series.key]: normalized } };
  });
  return { series: [series], points };
}

export async function fetchFrustrationTrendSafe(
  ctx: InsightsScopeContext,
  trendStart: Date,
  end: Date
): Promise<TimeSeries | undefined> {
  try {
    return await fetchFrustrationTrend(ctx, trendStart, end);
  } catch (error) {
    log.error("insights: frustration trend query failed; omitting chart", {
      organizationId: ctx.organizationId,
      scope: ctx.scope,
      error: error instanceof Error ? error.message : String(error),
    });
    return;
  }
}
