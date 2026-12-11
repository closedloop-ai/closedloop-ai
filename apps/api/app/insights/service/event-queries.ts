import type {
  CategoryBucket,
  TimeSeries,
  TimeSeriesSeries,
} from "@repo/api/src/types/insights";
import { labelize } from "@repo/api/src/utils/string";
import { Prisma, withDb } from "@repo/database";
import { canonicalizeTimeZone } from "@/lib/date-only";
import { toNumber } from "@/lib/prisma-number";
import { eachDayKey, runDailyBucketedQuery } from "../lib/daily-buckets";
import { bucketByLabelCounts } from "./buckets";
import { type InsightsScopeContext, sessionScopeSql } from "./scope";

export async function fetchEventTypeBuckets(
  ctx: InsightsScopeContext,
  start: Date,
  end: Date
): Promise<CategoryBucket[]> {
  const rows = await withDb((db) =>
    db.$queryRaw<{ eventType: string; n: bigint }[]>(Prisma.sql`
      ${scopedEventSessionsSql(ctx, start)}
      SELECT e.event_type AS "eventType", SUM(e.n)::bigint AS n
      FROM scoped_event_sessions s
      CROSS JOIN LATERAL (
        SELECT event_type, COUNT(*) AS n
        FROM agent_session_events
        WHERE agent_session_id = s.artifact_id
          AND event_created_at >= ${start}
          AND event_created_at <= ${end}
        GROUP BY event_type
      ) e
      GROUP BY e.event_type
    `)
  );
  return bucketByLabelCounts(
    rows.map((row) => ({
      label: labelize(row.eventType),
      value: toNumber(row.n),
    }))
  );
}

export async function fetchToolUsageBuckets(
  ctx: InsightsScopeContext,
  start: Date,
  end: Date
): Promise<CategoryBucket[]> {
  const rows = await withDb((db) =>
    db.$queryRaw<{ toolName: string; n: bigint }[]>(Prisma.sql`
      ${scopedEventSessionsSql(ctx, start)}
      SELECT e.tool_name AS "toolName", SUM(e.n)::bigint AS n
      FROM scoped_event_sessions s
      CROSS JOIN LATERAL (
        SELECT tool_name, COUNT(*) AS n
        FROM agent_session_events
        WHERE agent_session_id = s.artifact_id
          AND event_created_at >= ${start}
          AND event_created_at <= ${end}
          AND tool_name IS NOT NULL
        GROUP BY tool_name
      ) e
      GROUP BY e.tool_name
    `)
  );
  return bucketByLabelCounts(
    rows
      .filter(
        (row): row is typeof row & { toolName: string } => row.toolName !== null
      )
      .map((row) => ({ label: row.toolName, value: toNumber(row.n) }))
  );
}

export async function fetchEventVolume(
  ctx: InsightsScopeContext,
  trendStart: Date,
  end: Date,
  timeZone?: string
): Promise<TimeSeries> {
  const canonicalZone = timeZone ? canonicalizeTimeZone(timeZone) : null;
  const runQuery = (zone: string | undefined) => {
    const dayBucket = zone
      ? Prisma.sql`date_trunc('day', e.event_created_at AT TIME ZONE 'UTC' AT TIME ZONE ${zone}::text)`
      : Prisma.sql`date_trunc('day', e.event_created_at)`;
    return withDb((db) =>
      db.$queryRaw<{ day: string; n: number }[]>(
        Prisma.sql`
          ${scopedEventSessionsSql(ctx, trendStart)}
          SELECT to_char(g.bucket_day, 'YYYY-MM-DD') AS day, SUM(g.n)::int AS n
          FROM (
            SELECT e.bucket_day, SUM(e.n) AS n
            FROM scoped_event_sessions s
            CROSS JOIN LATERAL (
              SELECT
                ${dayBucket} AS bucket_day,
                COUNT(*)::int AS n
              FROM agent_session_events e
              WHERE e.agent_session_id = s.artifact_id
                AND e.event_created_at >= ${trendStart}
                AND e.event_created_at <= ${end}
              GROUP BY bucket_day
            ) e
            GROUP BY e.bucket_day
          ) g
          GROUP BY 1
        `
      )
    );
  };
  const { rows, bucketedZone } = await runDailyBucketedQuery(
    canonicalZone ?? undefined,
    runQuery
  );
  const counts = new Map(rows.map((row) => [row.day, row.n]));
  const series: TimeSeriesSeries = { key: "events", label: "Events" };
  const points = eachDayKey(trendStart, end, bucketedZone).map((date) => ({
    date,
    values: { [series.key]: counts.get(date) ?? 0 },
  }));
  return { series: [series], points };
}

function scopedEventSessionsSql(
  ctx: InsightsScopeContext,
  activeSince: Date
): Prisma.Sql {
  return Prisma.sql`WITH scoped_event_sessions AS MATERIALIZED (
    SELECT s.artifact_id
    FROM session_detail s
    JOIN artifacts a ON a.id = s.artifact_id
    WHERE (${sessionScopeSql(ctx)})
      AND s.last_activity_at >= ${activeSince}
  )`;
}
