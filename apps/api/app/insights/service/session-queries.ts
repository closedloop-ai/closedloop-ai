import { INSIGHTS_USER_BREAKDOWN_ROW_CAP } from "@closedloop-ai/loops-api/insights";
import type {
  CategoryBucket,
  TimeSeries,
  TimeSeriesSeries,
} from "@repo/api/src/types/insights";
import { labelize } from "@repo/api/src/utils/string";
import { Prisma, withDb } from "@repo/database";
import { SESSIONS_SURFACE_DATE_FIELD } from "@/app/agent-sessions/service/session-date-field";
import { toNumber } from "@/lib/prisma-number";
import { displayUserName } from "@/lib/user-display-name";
import { eachDayKey, runDailyBucketedQuery } from "../lib/daily-buckets";
import { bucketByLabelCounts } from "./buckets";
import type { SessionsWindow } from "./period";
import {
  type InsightsScopeContext,
  sessionScope,
  sessionScopeSql,
} from "./scope";

const MS_PER_SECOND = 1000;

export async function fetchAgentBuckets(
  ctx: InsightsScopeContext,
  start: Date,
  end: Date
): Promise<{ byStatus: CategoryBucket[]; byType: CategoryBucket[] }> {
  const rows = await withDb((db) =>
    db.$queryRaw<{ field: "status" | "type"; bucket: string; n: number }[]>(
      Prisma.sql`
        SELECT
          CASE WHEN GROUPING(status_bucket) = 0 THEN 'status' ELSE 'type' END AS field,
          COALESCE(status_bucket, type_bucket) AS bucket,
          COUNT(*)::int AS n
        FROM (
          SELECT
            CASE
              WHEN jsonb_typeof(elem -> 'status') = 'string'
                AND btrim(elem ->> 'status') <> ''
              THEN elem ->> 'status'
              ELSE 'unknown'
            END AS status_bucket,
            CASE
              WHEN jsonb_typeof(elem -> 'type') = 'string'
                AND btrim(elem ->> 'type') <> ''
              THEN elem ->> 'type'
              ELSE 'unknown'
            END AS type_bucket
          FROM session_detail s
          JOIN artifacts a ON a.id = s.artifact_id
          CROSS JOIN LATERAL jsonb_array_elements(
            CASE
              WHEN jsonb_typeof(s.agents) = 'array' THEN s.agents
              ELSE '[]'::jsonb
            END
          ) AS elem
          WHERE s.session_started_at >= ${start}
            AND s.session_started_at <= ${end}
            AND jsonb_typeof(elem) = 'object'
            AND (${sessionScopeSql(ctx)})
        ) unnested
        GROUP BY GROUPING SETS ((status_bucket), (type_bucket))
      `
    )
  );
  const bucketsFor = (field: "status" | "type"): CategoryBucket[] =>
    bucketByLabelCounts(
      rows
        .filter((row) => row.field === field)
        .map((row) => ({ label: labelize(row.bucket), value: row.n }))
    );
  return { byStatus: bucketsFor("status"), byType: bucketsFor("type") };
}

export async function fetchSessionRollup(
  ctx: InsightsScopeContext,
  window: SessionsWindow
): Promise<{
  sessionCount: number;
  runtimeMs: number;
  statusBuckets: CategoryBucket[];
}> {
  const rows = await withDb((db) =>
    db.$queryRaw<
      { status: string | null; n: number; runtimeSeconds: number | null }[]
    >(
      Prisma.sql`
        SELECT
          a.status AS status,
          COUNT(*)::int AS n,
          COALESCE(
            SUM(
              GREATEST(
                EXTRACT(EPOCH FROM (s.session_ended_at - s.session_started_at)),
                0
              )
            ),
            0
          ) AS "runtimeSeconds"
        FROM session_detail s
        JOIN artifacts a ON a.id = s.artifact_id
        WHERE ${sessionWindowSql(window)}
          AND (${sessionScopeSql(ctx)})
        GROUP BY a.status
      `
    )
  );
  let sessionCount = 0;
  let runtimeSeconds = 0;
  for (const row of rows) {
    sessionCount += row.n;
    runtimeSeconds += Number(row.runtimeSeconds ?? 0);
  }
  const statusBuckets = bucketByLabelCounts(
    rows.map((row) => ({
      label: labelize(row.status || "unknown"),
      value: row.n,
    }))
  );
  return {
    sessionCount,
    runtimeMs: Math.round(runtimeSeconds * MS_PER_SECOND),
    statusBuckets,
  };
}

export async function fetchUserBreakdown(
  ctx: InsightsScopeContext,
  start: Date,
  end: Date
): Promise<CategoryBucket[]> {
  const rows = await withDb((db) =>
    db.$queryRaw<
      {
        userId: string;
        firstName: string | null;
        lastName: string | null;
        email: string;
        n: number;
      }[]
    >(
      Prisma.sql`
        SELECT
          a.created_by_id AS "userId",
          u.first_name AS "firstName",
          u.last_name AS "lastName",
          u.email AS email,
          COUNT(*)::int AS n
        FROM session_detail s
        JOIN artifacts a ON a.id = s.artifact_id
        JOIN users u ON u.id = a.created_by_id
        -- Deliberately NOT aligned (ISS-10541). ISS-10604's ruling scoped the
        -- alignment to the Sessions count, the cost, and the day series under
        -- them; a per-user decomposition is none of those, it has no desktop
        -- analogue to stay in parity with, and the LIMIT below means its rows
        -- never summed to the tile anyway. Moving it would be an unstated
        -- population change on an org-visible chart with nothing asserting it.
        WHERE s.session_started_at >= ${start}
          AND s.session_started_at <= ${end}
          AND a.created_by_id IS NOT NULL
          AND (${sessionScopeSql(ctx)})
        GROUP BY a.created_by_id, u.first_name, u.last_name, u.email
        ORDER BY n DESC, u.email ASC, a.created_by_id ASC
        LIMIT ${INSIGHTS_USER_BREAKDOWN_ROW_CAP}
      `
    )
  );
  return rows.map((row) => ({
    key: row.userId,
    label: displayUserName({
      firstName: row.firstName,
      lastName: row.lastName,
      email: row.email,
    }),
    value: row.n,
  }));
}

async function fetchDailySessionSeries(
  ctx: InsightsScopeContext,
  trendStart: Date,
  end: Date,
  opts: {
    aggregateExpr: Prisma.Sql;
    seriesKey: string;
    seriesLabel: string;
    windowColumn: Prisma.Sql;
  }
): Promise<TimeSeries> {
  const runQuery = (timeZone: string | undefined) => {
    const dayExpr = timeZone
      ? Prisma.sql`date_trunc('day', (${opts.windowColumn} AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone})`
      : Prisma.sql`date_trunc('day', ${opts.windowColumn})`;
    return withDb((db) =>
      db.$queryRaw<{ day: string; n: number }[]>(
        Prisma.sql`
          SELECT
            to_char(${dayExpr}, 'YYYY-MM-DD') AS day,
            ${opts.aggregateExpr} AS n
          FROM session_detail s
          JOIN artifacts a ON a.id = s.artifact_id
          WHERE ${opts.windowColumn} >= ${trendStart}
            AND ${opts.windowColumn} <= ${end}
            AND (${sessionScopeSql(ctx)})
          GROUP BY day
        `
      )
    );
  };

  const { rows, bucketedZone } = await runDailyBucketedQuery(
    ctx.timeZone,
    runQuery
  );
  const counts = new Map(rows.map((row) => [row.day, row.n]));
  const series: TimeSeriesSeries = {
    key: opts.seriesKey,
    label: opts.seriesLabel,
  };
  const points = eachDayKey(trendStart, end, bucketedZone).map((date) => ({
    date,
    values: { [series.key]: counts.get(date) ?? 0 },
  }));
  return { series: [series], points };
}

export function fetchSessionActivity(
  ctx: InsightsScopeContext,
  trendStart: Date,
  end: Date
): Promise<TimeSeries> {
  return fetchDailySessionSeries(ctx, trendStart, end, {
    aggregateExpr: Prisma.sql`COUNT(*)::int`,
    seriesKey: "sessions",
    seriesLabel: "Sessions",
    windowColumn: sessionWindowColumn(),
  });
}

export function countSessions(
  ctx: InsightsScopeContext,
  start: Date | null,
  end: Date
): Promise<number> {
  if (!start) {
    return Promise.resolve(0);
  }
  return withDb((db) =>
    db.sessionDetail.count({
      where: {
        ...sessionScope(ctx),
        ...sessionWindowWhere({ start, end }),
      },
    })
  );
}

export function fetchToolRunsByDay(
  ctx: InsightsScopeContext,
  trendStart: Date,
  end: Date
): Promise<TimeSeries> {
  return fetchDailySessionSeries(ctx, trendStart, end, {
    aggregateExpr: Prisma.sql`SUM(s.tool_use_count)::int`,
    seriesKey: "tool-runs",
    seriesLabel: "Tool runs",
    windowColumn: Prisma.sql`s.session_started_at`,
  });
}

export async function sumSessionCost(
  ctx: InsightsScopeContext,
  window: SessionsWindow
): Promise<number> {
  const result = await withDb((db) =>
    db.sessionDetail.aggregate({
      _sum: { estimatedCost: true },
      where: {
        ...sessionScope(ctx),
        ...sessionWindowWhere(window),
      },
    })
  );
  return toNumber(result._sum.estimatedCost);
}

export async function sumToolRuns(
  ctx: InsightsScopeContext,
  start: Date | null,
  end: Date
): Promise<number> {
  if (!start) {
    return 0;
  }
  const result = await withDb((db) =>
    db.sessionDetail.aggregate({
      _sum: { toolUseCount: true },
      where: {
        ...sessionScope(ctx),
        sessionStartedAt: { gte: start, lte: end },
      },
    })
  );
  return result._sum.toolUseCount ?? 0;
}

function sessionWindowColumn(): Prisma.Sql {
  return Prisma.sql`s.last_activity_at`;
}

function sessionWindowWhere(
  window: SessionsWindow
): Prisma.SessionDetailWhereInput {
  if (!(window.start || window.end)) {
    return {};
  }
  return {
    [SESSIONS_SURFACE_DATE_FIELD]: {
      ...(window.start ? { gte: window.start } : {}),
      ...(window.end ? { lte: window.end } : {}),
    },
  };
}

function sessionWindowSql(window: SessionsWindow): Prisma.Sql {
  const lower = window.start
    ? Prisma.sql`${sessionWindowColumn()} >= ${window.start}`
    : Prisma.sql`TRUE`;
  const upper = window.end
    ? Prisma.sql`${sessionWindowColumn()} <= ${window.end}`
    : Prisma.sql`TRUE`;
  return Prisma.sql`${lower} AND ${upper}`;
}
