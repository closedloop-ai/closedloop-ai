import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { cn } from "@repo/design-system/lib/utils";
import type { ReactNode } from "react";
import { SUMMARY_CARD_LABEL_ROW_BASELINE_CLASS } from "../../../shared/components/summary-card-row";
import { isKpiTile, resolveTileVocabulary } from "../../lib/tile-catalog";
import { AiImpactCardLoading } from "./ai-impact-card";
import {
  DASHBOARD_METRIC_CARD_CLASS_NAME,
  DashboardCard,
} from "./dashboard-card";
import { EventActivityHeatmap } from "./event-activity-heatmap";
import "../../../shared/components/paged-list-loading.css";
import {
  DASHBOARD_ROWS,
  type DashboardRow,
  DashboardRowTour,
  resolveRowTiles,
} from "./dashboard-tiles";

const CHART_CARD_RADIUS = "rounded-[1.25rem]";

const PR_TREND_CARD_HEIGHT = 320;
const DISTRIBUTION_CARD_HEIGHT = 320;

export function DashboardStatsRowSkeleton() {
  const tiles = resolveRowTiles(STATS_ROW)
    .map(resolveTileVocabulary)
    .filter(isKpiTile);
  return (
    <div
      className={cn(
        "grid grid-cols-1 items-stretch gap-3 lg:grid-cols-3 xl:grid-cols-5",
        SUMMARY_CARD_LABEL_ROW_BASELINE_CLASS
      )}
    >
      {tiles.map((tile) => (
        <MetricCard
          className={DASHBOARD_METRIC_CARD_CLASS_NAME}
          deltaPlaceholder={<Skeleton className="h-6 w-24 rounded-full" />}
          key={tile.id}
          label={tile.title}
          loading
          value={null}
        />
      ))}
    </div>
  );
}

function ChartCardSkeleton({ height }: { height: number }) {
  return (
    <Skeleton className={CHART_CARD_RADIUS} style={{ height: `${height}px` }} />
  );
}

function ChartBandSkeleton({ bandClassName }: { bandClassName: string }) {
  return (
    <DashboardCard contentHasOwnTitle fixedHeightClassName={bandClassName}>
      <Skeleton className="h-full w-full" />
    </DashboardCard>
  );
}

export function DashboardActivityRowSkeleton() {
  return (
    <DashboardCard contentHasOwnTitle>
      <EventActivityHeatmap heatmap={undefined} loading periodLabel="" />
    </DashboardCard>
  );
}

export function DashboardModelsRowSkeleton() {
  return <ChartBandSkeleton bandClassName="h-[340px]" />;
}

export function DashboardAutonomyRowSkeleton() {
  return <ChartBandSkeleton bandClassName="h-[300px]" />;
}

export function DashboardPrsRowSkeleton() {
  return <ChartCardSkeleton height={PR_TREND_CARD_HEIGHT} />;
}

export function DashboardDistributionRowSkeleton() {
  return (
    <div className="grid min-w-0 gap-3 lg:grid-cols-2">
      <Skeleton
        className={CHART_CARD_RADIUS}
        style={{ height: `${DISTRIBUTION_CARD_HEIGHT}px` }}
      />
      <Skeleton
        className={CHART_CARD_RADIUS}
        style={{ height: `${DISTRIBUTION_CARD_HEIGHT}px` }}
      />
    </div>
  );
}

export function DashboardRowSkeleton({ row }: { row: DashboardRow }) {
  return (
    <LoadingShimmer>
      <DashboardRowShape row={row} />
    </LoadingShimmer>
  );
}

export function DashboardLoadingStatus({ label }: { label: string }) {
  return (
    <span
      aria-live="polite"
      className="sr-only"
      data-dashboard-loading-status=""
      role="status"
    >
      {label}
    </span>
  );
}

export const DASHBOARD_LOADING_LABEL = "Loading dashboard";
export const RECENT_SESSIONS_LOADING_LABEL = "Loading recent sessions";

function LoadingShimmer({ children }: { children: ReactNode }) {
  return (
    <div aria-hidden="true" className="list-loading-shimmer" inert>
      {children}
    </div>
  );
}

function DashboardRowShape({ row }: { row: DashboardRow }) {
  switch (row.tour) {
    case "stats":
      return <DashboardStatsRowSkeleton />;
    case "activity":
      return <DashboardActivityRowSkeleton />;
    case "models":
      return <DashboardModelsRowSkeleton />;
    case "autonomy":
      return <DashboardAutonomyRowSkeleton />;
    case "frustration":
      return <DashboardAutonomyRowSkeleton />;
    case "prs":
      return <DashboardPrsRowSkeleton />;
    case "distribution":
      return <DashboardDistributionRowSkeleton />;
    default:
      return <DashboardPrsRowSkeleton />;
  }
}

export function DashboardAiImpactSkeleton() {
  return (
    <LoadingShimmer>
      <AiImpactCardLoading />
    </LoadingShimmer>
  );
}

const STATS_ROW: DashboardRow = DASHBOARD_ROWS.find(
  (row) => row.tour === DashboardRowTour.Stats
) ?? { tour: DashboardRowTour.Stats, tileIds: [] };
