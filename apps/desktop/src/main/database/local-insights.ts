import type {
  AgentsInsightsResponse,
  DeliveryInsightsResponse,
  InsightsPeriod,
  KpiStat,
  UtilizationInsightsResponse,
} from "@closedloop-ai/loops-api/insights";
import {
  InsightsSection,
  KpiFormat,
  kpi,
} from "@closedloop-ai/loops-api/insights";
import { labelize } from "@repo/api/src/utils/string";
import {
  sessionDateWindowNotNullSql,
  sessionDateWindowTsExpr,
} from "../agent-sync/session-date-window.js";
import {
  type DayCount,
  localDay,
  localHour,
  numberOrZero as num,
} from "./db-helpers.js";
import { computeAgents } from "./local-insights-agents.js";
import { computeDelivery } from "./local-insights-delivery.js";
import { windowPopulationField } from "./local-insights-population.js";
import { eachDay, type Range, resolveRange } from "./local-insights-range.js";
import { gapFilledSeries } from "./local-insights-series.js";
import { buildUtilizationTileAvailability } from "./local-insights-tiles.js";
import { sessionsWindowSql } from "./local-insights-window-sql.js";
import {
  excludeNonDeliveryOnlyArtifacts,
  resolveNonDeliveryOnlyArtifactIds,
} from "./non-delivery-artifacts.js";
import type { DesktopPrisma } from "./prisma-client.js";

type LocalInsightsResponse =
  | DeliveryInsightsResponse
  | UtilizationInsightsResponse
  | AgentsInsightsResponse;

export function computeLocalInsights(
  prisma: DesktopPrisma,
  section: typeof InsightsSection.Delivery,
  period: InsightsPeriod,
  now?: Date
): Promise<DeliveryInsightsResponse>;
export function computeLocalInsights(
  prisma: DesktopPrisma,
  section: typeof InsightsSection.Utilization,
  period: InsightsPeriod,
  now?: Date
): Promise<UtilizationInsightsResponse>;
export function computeLocalInsights(
  prisma: DesktopPrisma,
  section: typeof InsightsSection.Agents,
  period: InsightsPeriod,
  now?: Date
): Promise<AgentsInsightsResponse>;
export function computeLocalInsights(
  prisma: DesktopPrisma,
  section: InsightsSection,
  period: InsightsPeriod,
  now?: Date
): Promise<LocalInsightsResponse>;
export function computeLocalInsights(
  prisma: DesktopPrisma,
  section: InsightsSection,
  period: InsightsPeriod,
  now: Date = new Date()
): Promise<LocalInsightsResponse> {
  const range = resolveRange(period, now);
  if (section === InsightsSection.Agents) {
    return computeAgents(prisma, range);
  }
  if (section === InsightsSection.Utilization) {
    return computeUtilization(prisma, range);
  }
  return computeDelivery(prisma, range);
}

async function computeUtilization(
  prisma: DesktopPrisma,
  range: Range
): Promise<UtilizationInsightsResponse> {
  const windowTs = sessionDateWindowTsExpr(range.dateWindowField);
  const windowNotNull = sessionDateWindowNotNullSql(range.dateWindowField);
  const sessionsWindow = sessionsWindowSql(
    range.dateWindowField,
    range.sessionsWindow
  );
  const totals = await prisma.read((reader) =>
    reader.$queryRawUnsafe<
      {
        sessions: bigint;
        runtime_ms: number;
      }[]
    >(
      `SELECT COUNT(*) AS sessions,
              COALESCE(SUM(
                (unixepoch(s.ended_at, 'subsec') - unixepoch(s.started_at, 'subsec')) * 1000
              ) FILTER (
                WHERE s.ended_at IS NOT NULL
                  AND s.ended_at > s.started_at
              ), 0) AS runtime_ms
       FROM sessions s
       WHERE ${sessionsWindow.sql}`,
      ...sessionsWindow.params
    )
  );
  const perDay = await prisma.read((reader) =>
    reader.$queryRawUnsafe<DayCount[]>(
      `SELECT ${localDay(windowTs)} AS day, COUNT(*) AS n
       FROM sessions s
       WHERE ${windowNotNull} AND ${windowTs} BETWEEN $1 AND $2
       GROUP BY day`,
      range.trendStartIso,
      range.elapsedEndIso
    )
  );
  const eventsPerDay = await prisma.read((reader) =>
    reader.$queryRawUnsafe<DayCount[]>(
      `SELECT ${localDay("e.created_at")} AS day,
              COUNT(*) AS n
       FROM events e
       JOIN sessions s ON s.id = e.session_id
       WHERE e.created_at IS NOT NULL
         AND e.created_at BETWEEN $1 AND $2
       GROUP BY day`,
      range.trendStartIso,
      range.elapsedEndIso
    )
  );
  const eventsByType = await prisma.read((reader) =>
    reader.$queryRawUnsafe<
      { event_type: string; n: bigint; total: bigint; categories: bigint }[]
    >(
      `SELECT e.event_type AS event_type,
              COUNT(*) AS n,
              SUM(COUNT(*)) OVER () AS total,
              COUNT(*) OVER () AS categories
       FROM events e
       JOIN sessions s ON s.id = e.session_id
       WHERE s.started_at IS NOT NULL
         AND s.started_at BETWEEN $1 AND $2
       GROUP BY e.event_type
       ORDER BY n DESC
       LIMIT 12`,
      range.startIso,
      range.endIso
    )
  );
  const sessionsByStatus = await prisma.client.session.groupBy({
    by: ["status"],
    where: {
      [range.dateWindowField]: {
        gte: range.sessionsWindow.startDate,
        lte: range.sessionsWindow.endDate,
      },
    },
    _count: { _all: true },
  });
  const nonDeliveryOnlyIds = await prisma.read((reader) =>
    resolveNonDeliveryOnlyArtifactIds(reader)
  );
  const reviewBacklog = await prisma.read((reader) =>
    reader.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT COUNT(*) AS n
       FROM artifacts
       WHERE kind = 'pull_request'
         -- ISS-5764: a PR this corpus only ever NAMED in prose is not in its
         -- review backlog. Same delivery-population gate the capture/merge
         -- KPIs use.
         AND ${excludeNonDeliveryOnlyArtifacts("artifacts.id", nonDeliveryOnlyIds)}
         AND COALESCE(observed_at, created_at) IS NOT NULL`
    )
  );
  const heatmapRows = await prisma.read((reader) =>
    reader.$queryRawUnsafe<
      { day: string; hour: bigint; human: bigint; agent: bigint }[]
    >(
      `SELECT ${localDay("b.ts")} AS day,
              ${localHour("b.ts")} AS hour,
              SUM(CASE WHEN b.turn_kind = 'human' THEN b.turn_count ELSE 0 END) AS human,
              SUM(CASE WHEN b.turn_kind = 'agent' THEN b.turn_count ELSE 0 END) AS agent
       FROM session_turn_bucket b
       JOIN sessions s ON s.id = b.session_id
       WHERE s.started_at IS NOT NULL AND s.started_at BETWEEN $1 AND $2
       GROUP BY day, hour
       HAVING day IS NOT NULL`,
      range.trendStartIso,
      range.elapsedEndIso
    )
  );
  const heatmap = heatmapRows
    .map((r) => ({
      day: r.day,
      hour: num(r.hour),
      human: num(r.human),
      agent: num(r.agent),
    }))
    .sort((a, b) => {
      if (a.day !== b.day) {
        return a.day < b.day ? -1 : 1;
      }
      return a.hour - b.hour;
    });

  const row = totals[0];
  const reviewBacklogCount = num(reviewBacklog[0]?.n);
  const kpis: KpiStat[] = [
    kpi(
      "sessions",
      "Sessions",
      num(row?.sessions),
      KpiFormat.Number,
      "agent sessions run"
    ),
    kpi(
      "runtime",
      "Agent runtime",
      num(row?.runtime_ms),
      KpiFormat.Duration,
      "hours of agent execution"
    ),
    kpi(
      "backlog",
      "Review backlog",
      reviewBacklogCount,
      KpiFormat.Number,
      "open PRs awaiting review"
    ),
    kpi(
      "events",
      "Events",
      num(eventsByType[0]?.total),
      KpiFormat.Number,
      "captured local events"
    ),
  ];

  const activity = new Map(perDay.map((r) => [r.day, num(r.n)]));
  const eventVolume = new Map(eventsPerDay.map((r) => [r.day, num(r.n)]));
  return {
    kpis,
    tileAvailability: buildUtilizationTileAvailability(),
    charts: {
      eventActivity: gapFilledSeries(activity, range, {
        key: "sessions",
        label: "Sessions",
      }),
      eventVolume: gapFilledSeries(eventVolume, range, {
        key: "events",
        label: "Events",
      }),
      activityHeatmap: {
        days: eachDay(range.trendStartIso, range.elapsedEndIso),
        cells: heatmap.map((r) => ({
          day: r.day,
          hour: num(r.hour),
          human: num(r.human),
          agent: num(r.agent),
        })),
      },
      eventsByType: eventsByType.map((row) => ({
        key: row.event_type,
        label: labelize(row.event_type),
        value: num(row.n),
        ...windowPopulationField(row),
      })),
      sessionsByStatus: [...sessionsByStatus]
        .sort((a, b) => b._count._all - a._count._all)
        .map((g) => ({
          key: g.status,
          label: labelize(g.status),
          value: num(g._count._all),
        })),
      reviewQueue: [],
    },
  };
}
