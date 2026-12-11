import { isDeltaCapped } from "@closedloop-ai/loops-api/insights";
import type { ActivityHeatmap, TimeSeries } from "@repo/api/src/types/insights";
import { InsightsSection } from "@repo/api/src/types/insights";
import type { GitHubConnectTarget } from "@repo/app/github/lib/github-connect-target";
import {
  InsightsTile,
  renderTileAvailabilityDetail,
} from "@repo/app/insights/components/insights-tile";
import { KpiDeltaPlaceholder } from "@repo/app/insights/components/kpi-delta-placeholder";
import { isKpiValueAbsent } from "@repo/app/insights/components/kpi-stat-tile";
import {
  type InsightsSectionData,
  selectKpi,
} from "@repo/app/insights/components/tile-content";
import { formatKpiTileValue } from "@repo/app/insights/lib/format";
import { kpiNoComparisonReason } from "@repo/app/insights/lib/kpi-no-comparison-copy";
import { InsightsKpiKey } from "@repo/app/insights/lib/kpi-polarity";
import type { InsightsTileAvailability } from "@repo/app/insights/lib/tile-availability";
import type {
  KpiTileDescriptor,
  TileDescriptor,
} from "@repo/app/insights/lib/tile-catalog";
import {
  isKpiTile,
  resolveTileVocabulary,
} from "@repo/app/insights/lib/tile-catalog";
import { SUMMARY_CARD_LABEL_ROW_BASELINE_CLASS } from "@repo/app/shared/components/summary-card-row";
import { useMetricCardHideUnavailable } from "@repo/app/shared/feature-flags/use-metric-card-hide-unavailable";
import { useMetricDeltaTreatment } from "@repo/app/shared/feature-flags/use-metric-delta-treatment";
import { hiddenMetricCardIds } from "@repo/app/shared/lib/metric-card-hide-policy";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import { cn } from "@repo/design-system/lib/utils";
import { type ReactNode, useMemo } from "react";
import { AutonomyTrendChart } from "./autonomy-trend-chart";
import {
  DASHBOARD_METRIC_CARD_CLASS_NAME,
  DashboardCard,
} from "./dashboard-card";
import {
  DashboardRowUpdatingNotice,
  STALE_DELTA_LABEL,
  STALE_PERIOD_LABEL,
  useDebouncedVisibility,
} from "./dashboard-refreshing";
import type { DASHBOARD_ROWS } from "./dashboard-tiles";
import { resolveRowTiles } from "./dashboard-tiles";
import { EventActivityHeatmap } from "./event-activity-heatmap";
import { FrustrationTrendChart } from "./frustration-trend-chart";
import { ModelUsageChart } from "./model-usage-chart";
import { OverviewCostKpiCard } from "./overview-cost-kpi-card";

type DashboardRow = (typeof DASHBOARD_ROWS)[number];
type GetDashboardTileAvailability = (
  tile: TileDescriptor
) => InsightsTileAvailability;

const VOLUME_TREND_BY_KPI_KEY: Readonly<
  Record<string, { chart: "klocTrend" | "locTrend"; series: string }>
> = {
  [InsightsKpiKey.Kloc]: { chart: "klocTrend", series: "kloc" },
  [InsightsKpiKey.Loc]: { chart: "locTrend", series: "loc" },
};

function kpiSparkline(
  tileId: string,
  dataKey: string,
  sections: InsightsSectionData
): number[] | undefined {
  const values = (
    points: { values: Record<string, number | null> }[] | undefined,
    key: string
  ) => points?.map((point) => point.values[key] ?? 0);
  switch (tileId) {
    case "kpi:sessions":
      return values(
        sections[InsightsSection.Utilization]?.charts.eventActivity.points,
        "sessions"
      );
    case "kpi:merged":
      return values(
        sections[InsightsSection.Delivery]?.charts.prTrend.points,
        "merged"
      );
    case "kpi:kloc": {
      const trend = VOLUME_TREND_BY_KPI_KEY[dataKey];
      if (trend === undefined) {
        return undefined;
      }
      const volume = sections[InsightsSection.Delivery]?.kpis.find(
        (stat) => stat.key === dataKey
      );
      if (volume?.value == null) {
        return undefined;
      }
      return values(
        sections[InsightsSection.Delivery]?.charts[trend.chart]?.points,
        trend.series
      );
    }
    default:
      return undefined;
  }
}

export function DashboardRowContent({
  row,
  sections,
  heatmap,
  modelSeries,
  modelTokenSeries,
  autonomySeries,
  frustrationSeries,
  periodLabel = "Last 90 days",
  deltaLabel = "all time",
  getTileAvailability,
  githubConnect,
  stale = false,
}: DashboardRowContentProps) {
  const disclosed = useDebouncedVisibility(stale);
  const windowLabel = disclosed ? STALE_PERIOD_LABEL : periodLabel;
  const comparisonLabel = disclosed ? STALE_DELTA_LABEL : deltaLabel;
  return renderDashboardRowBody({
    autonomySeries,
    deltaLabel: comparisonLabel,
    frustrationSeries,
    getTileAvailability,
    githubConnect,
    heatmap,
    modelSeries,
    modelTokenSeries,
    row,
    sections,
    stale: disclosed,
    windowLabel,
  });
}

function rowNotice(stale: boolean, gutterClassName?: string): ReactNode {
  return (
    <DashboardRowUpdatingNotice className={gutterClassName} stale={stale} />
  );
}

type DashboardRowContentProps = {
  row: DashboardRow;
  sections: InsightsSectionData;
  heatmap: ActivityHeatmap | undefined;
  modelSeries: TimeSeries | undefined;
  modelTokenSeries?: TimeSeries | undefined;
  autonomySeries: TimeSeries | undefined;
  frustrationSeries?: TimeSeries | undefined;
  periodLabel?: string;
  deltaLabel?: string;
  getTileAvailability?: GetDashboardTileAvailability;
  githubConnect?: GitHubConnectTarget;
  stale?: boolean;
};

function renderDashboardRowBody({
  row,
  sections,
  heatmap,
  modelSeries,
  modelTokenSeries,
  autonomySeries,
  frustrationSeries,
  windowLabel,
  deltaLabel,
  getTileAvailability,
  githubConnect,
  stale,
}: Omit<DashboardRowContentProps, "periodLabel" | "stale"> & {
  deltaLabel: string;
  windowLabel: string;
  stale: boolean;
}) {
  const notice = rowNotice(stale, CARD_GUTTER_CLASS);
  if (row.tour === "activity") {
    return (
      <DashboardCard
        contentHasOwnTitle
        expandLabel="Event Activity"
        notice={notice}
      >
        <EventActivityHeatmap heatmap={heatmap} periodLabel={windowLabel} />
      </DashboardCard>
    );
  }
  if (row.tour === "models") {
    return (
      <DashboardCard
        contentHasOwnTitle
        expandLabel="Model cost over time"
        fixedHeightClassName="h-[340px]"
        notice={notice}
      >
        <ModelUsageChart series={modelSeries} tokenSeries={modelTokenSeries} />
      </DashboardCard>
    );
  }
  if (row.tour === "autonomy") {
    return (
      <DashboardCard
        contentHasOwnTitle
        expandLabel="Autonomy Over Time"
        fixedHeightClassName="h-[300px]"
        notice={notice}
      >
        <AutonomyTrendChart series={autonomySeries} />
      </DashboardCard>
    );
  }
  if (row.tour === "frustration") {
    return (
      <DashboardCard
        expandLabel="Frustration Trend"
        fixedHeightClassName="h-[300px]"
        notice={notice}
      >
        <FrustrationTrendChart series={frustrationSeries} />
      </DashboardCard>
    );
  }
  return (
    <TileRow
      deltaLabel={deltaLabel}
      getTileAvailability={getTileAvailability}
      githubConnect={githubConnect}
      row={row}
      sections={sections}
      stale={stale}
    />
  );
}

function TileRow({
  row,
  sections,
  deltaLabel = "all time",
  getTileAvailability,
  githubConnect,
  stale,
}: {
  row: DashboardRow;
  sections: InsightsSectionData;
  deltaLabel?: string;
  getTileAvailability?: GetDashboardTileAvailability;
  githubConnect?: GitHubConnectTarget;
  stale: boolean;
}) {
  const tiles = useMemo(
    () => resolveRowTiles(row).map(resolveTileVocabulary),
    [row]
  );
  if (row.tour === "stats") {
    const notice = rowNotice(stale);
    const kpiGrid = (
      <StatsKpiRow
        deltaLabel={deltaLabel}
        getTileAvailability={getTileAvailability}
        githubConnect={githubConnect}
        sections={sections}
        tiles={tiles}
      />
    );
    return (
      <div className="flex min-w-0 flex-col gap-2">
        {notice}
        {kpiGrid}
      </div>
    );
  }
  const fullWidth = tiles.length === 1;
  const even = row.tour === "distribution";
  let gridColumnsClass = "";
  if (!fullWidth) {
    gridColumnsClass = even ? "lg:grid-cols-2" : "lg:grid-cols-3";
  }
  return (
    <div className={`grid min-w-0 gap-3 ${gridColumnsClass}`}>
      {tiles.map((tile, index) => (
        <div
          className={`h-[320px] min-w-0 ${
            !(fullWidth || even) && index === 0 ? "lg:col-span-2" : ""
          }`}
          key={tile.id}
        >
          <InsightsTile
            availability={getTileAvailability?.(tile)}
            githubConnect={githubConnect}
            notice={index === 0 ? rowNotice(stale, TILE_GUTTER_CLASS) : null}
            pinned={false}
            sections={sections}
            tile={tile}
            variant="section"
            withSupportingCopy
          />
        </div>
      ))}
    </div>
  );
}

function OverviewKpiCard({
  tile,
  sections,
  deltaLabel,
  hidden,
}: {
  tile: KpiTileDescriptor;
  sections: InsightsSectionData;
  deltaLabel: string;
  hidden: boolean;
}) {
  const deltaTreatment = useMetricDeltaTreatment();
  const kpi = selectKpi(tile, sections);
  const hasDelta = typeof kpi?.deltaPct === "number";
  const deltaCapped = hasDelta && isDeltaCapped(kpi?.deltaPct ?? null);
  if (tile.id === "kpi:cost") {
    return (
      <OverviewCostKpiCard
        deltaCapped={deltaCapped}
        deltaLabel={deltaLabel}
        hasDelta={hasDelta}
        hidden={hidden}
        kpi={kpi}
        sparkline={kpiSparkline(tile.id, tile.dataKey, sections)}
      />
    );
  }
  if (hidden) {
    return null;
  }
  const deltaValue = hasDelta ? (kpi?.deltaPct ?? undefined) : undefined;
  const commonProps = {
    className: DASHBOARD_METRIC_CARD_CLASS_NAME,
    info: kpi?.sub ? { what: kpi.sub } : undefined,
    label: tile.title,
    sparkline: kpiSparkline(tile.id, tile.dataKey, sections),
    unitLabel: kpi ? tile.unitLabel : undefined,
    value: kpi ? formatKpiTileValue(kpi.value, kpi.format) : "—",
  };
  if (deltaValue === undefined) {
    return (
      <MetricCard
        {...commonProps}
        deltaPlaceholder={
          <KpiDeltaPlaceholder
            reason={kpiNoComparisonReason(kpi?.deltaBasis)}
          />
        }
      />
    );
  }
  return (
    <MetricCard
      {...commonProps}
      delta={deltaValue}
      deltaCapped={deltaCapped}
      deltaLabel={deltaLabel}
      deltaPolarity={tile.polarity}
      deltaTreatment={deltaTreatment}
    />
  );
}

function OverviewMetricOverride({
  detail,
  title,
}: {
  detail: ReactNode;
  title: string;
}) {
  return (
    <MetricCard
      className={`${DASHBOARD_METRIC_CARD_CLASS_NAME} min-h-[132px]`}
      detail={detail}
      label={title}
      value={null}
    />
  );
}

function StatsKpiRow({
  tiles,
  sections,
  deltaLabel,
  getTileAvailability,
  githubConnect,
}: {
  tiles: TileDescriptor[];
  sections: InsightsSectionData;
  deltaLabel: string;
  getTileAvailability?: GetDashboardTileAvailability;
  githubConnect?: GitHubConnectTarget;
}) {
  const hideUnavailable = useMetricCardHideUnavailable();
  const cards = tiles.filter(isKpiTile).map((tile) => {
    const availabilityDetail = renderTileAvailabilityDetail({
      availability: getTileAvailability?.(tile),
      githubConnect,
      withSupportingCopy: true,
    });
    return {
      availabilityDetail,
      id: tile.id,
      notComputable:
        !availabilityDetail &&
        isKpiValueAbsent(selectKpi(tile, sections)?.value),
      tile,
    };
  });
  const hidden = hiddenMetricCardIds({ cards, enabled: hideUnavailable });
  return (
    <div
      className={cn(
        "grid grid-cols-1 items-stretch gap-3 lg:grid-cols-3 xl:grid-cols-5",
        SUMMARY_CARD_LABEL_ROW_BASELINE_CLASS
      )}
    >
      {cards.map((card) => {
        if (card.availabilityDetail) {
          return (
            <OverviewMetricOverride
              detail={card.availabilityDetail}
              key={card.id}
              title={card.tile.title}
            />
          );
        }
        return (
          <OverviewKpiCard
            deltaLabel={deltaLabel}
            hidden={hidden.has(card.id)}
            key={card.id}
            sections={sections}
            tile={card.tile}
          />
        );
      })}
    </div>
  );
}

const CARD_GUTTER_CLASS = "px-4 sm:px-6";

const TILE_GUTTER_CLASS = "px-6";
