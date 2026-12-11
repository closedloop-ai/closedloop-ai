"use client";
import type { GitHubConnectTarget } from "@repo/app/github/lib/github-connect-target";
import {
  ANALYZED_SESSION_SOURCES,
  ANALYZED_SESSION_SOURCES_WITHOUT_GROK,
  formatAnalyzedSessionSources,
} from "@repo/app/onboarding/lib/analyzed-session-sources";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { GROK_SESSION_COLLECTION_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { CategoryBarChart } from "@repo/design-system/components/ui/category-bar-chart";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import { TimeSeriesAreaChart } from "@repo/design-system/components/ui/time-series-area-chart";
import type { Harness } from "@repo/lib/harness/types";
import { ActivityIcon, Clock3Icon } from "lucide-react";
import { type ReactNode, useCallback } from "react";
import type { InsightsTileAvailability } from "../../lib/tile-availability";
import type { TileDescriptor } from "../../lib/tile-catalog";
import {
  getTile,
  INSIGHTS_PR_BY_REPO_CHART_TILE_ID,
  resolveTileVocabulary,
} from "../../lib/tile-catalog";
import {
  renderTileAvailabilityDetail,
  renderTileAvailabilityOverride,
} from "../insights-tile";
import { AiImpactCard } from "./ai-impact-card";
import {
  DASHBOARD_METRIC_CARD_CLASS_NAME,
  DashboardCard,
} from "./dashboard-card";

const DASHBOARD_EMPTY_LOCAL_TITLE = "No agent sessions yet";

const DASHBOARD_EMPTY_CLOUD_TITLE = "No sessions in this workspace yet";

const describeLocalEmpty = (sources: readonly Harness[]): string =>
  `Start using ${formatAnalyzedSessionSources(sources, "disjunction")} on this Mac and your sessions will appear here automatically — computed locally, nothing uploaded.`;

const LOCAL_EMPTY_DESCRIPTION = describeLocalEmpty(
  ANALYZED_SESSION_SOURCES_WITHOUT_GROK
);

const LOCAL_EMPTY_DESCRIPTION_WITH_GROK = describeLocalEmpty(
  ANALYZED_SESSION_SOURCES
);

const CLOUD_EMPTY_DESCRIPTION =
  "Sessions appear here once a connected device has synced them. Anything still uploading from this Mac isn't counted yet.";

const EMPTY_METRICS = [
  { tileId: "kpi:sessions", detail: "No sessions synced yet" },
  { tileId: "kpi:cost", detail: "No priced usage yet" },
  { tileId: "kpi:merged", detail: "No merged PRs yet" },
  { tileId: "kpi:pr-size", detail: "No merged lines yet" },
  { tileId: "kpi:kloc", detail: "No merged lines yet" },
] as const;

const MODEL_SERIES = [
  { key: "claude", label: "Claude" },
  { key: "codex", label: "Codex" },
];

const PR_SERIES = [{ key: "merged", label: "Merged PRs" }];

const NO_POINTS: never[] = [];

const NO_CATEGORIES: never[] = [];

const MODEL_COST_CARD_TITLE = "Model cost over time";

const MODEL_CARD_HEIGHT = "h-[340px]";

const TILE_CARD_HEIGHT = "h-[320px]";

export function DashboardEmptySurface({
  readsCloud,
  getTileAvailability,
  githubConnect,
}: Readonly<{
  readsCloud: boolean;
  getTileAvailability?: (tile: TileDescriptor) => InsightsTileAvailability;
  githubConnect?: GitHubConnectTarget;
}>) {
  const tileTitle = useTileTitle();
  const localEmptyDescription = useFeatureFlagEnabledOptional(
    GROK_SESSION_COLLECTION_FEATURE_FLAG_KEY
  )
    ? LOCAL_EMPTY_DESCRIPTION_WITH_GROK
    : LOCAL_EMPTY_DESCRIPTION;
  const chartAvailability = (tileId: string): ReactNode =>
    renderTileAvailabilityOverride({
      availability: tileAvailability({ getTileAvailability, tileId }),
      githubConnect,
      withSupportingCopy: true,
    });
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-1 items-stretch gap-3 lg:grid-cols-3 xl:grid-cols-5">
        {EMPTY_METRICS.map((metric) => (
          <EmptyMetricCard
            detail={metric.detail}
            getTileAvailability={getTileAvailability}
            githubConnect={githubConnect}
            key={metric.tileId}
            tileId={metric.tileId}
          />
        ))}
      </div>

      <AiImpactCard
        getTileAvailability={getTileAvailability}
        githubConnect={githubConnect}
        sections={{}}
      />

      <DashboardCard
        description="Each agent run and human input in the selected range"
        title="Event Activity"
      >
        <EmptyState
          className="min-h-52 py-8"
          description="Activity will appear after your first agent session is discovered."
          icon={ActivityIcon}
          title="No activity yet"
        />
      </DashboardCard>

      <DashboardCard
        description={
          readsCloud
            ? "Every agent run synced to this workspace"
            : "Every agent run found on this device"
        }
        title="Recent Sessions"
      >
        <EmptyState
          className="min-h-52 py-8"
          description={
            readsCloud ? CLOUD_EMPTY_DESCRIPTION : localEmptyDescription
          }
          icon={Clock3Icon}
          title={
            readsCloud
              ? DASHBOARD_EMPTY_CLOUD_TITLE
              : DASHBOARD_EMPTY_LOCAL_TITLE
          }
        />
      </DashboardCard>

      <DashboardCard
        fixedHeightClassName={MODEL_CARD_HEIGHT}
        title={MODEL_COST_CARD_TITLE}
      >
        <TimeSeriesAreaChart
          emptyMessage="No model cost yet"
          points={NO_POINTS}
          series={MODEL_SERIES}
        />
      </DashboardCard>

      <DashboardCard
        description="Pull requests merged over time"
        fixedHeightClassName={TILE_CARD_HEIGHT}
        title={tileTitle("chart:prTrend")}
      >
        {chartAvailability("chart:prTrend") ?? (
          <TimeSeriesAreaChart
            emptyMessage="No merged PRs yet"
            points={NO_POINTS}
            series={PR_SERIES}
          />
        )}
      </DashboardCard>

      <div className="grid min-w-0 gap-3 lg:grid-cols-2">
        <DashboardCard
          description="Total cost by model"
          fixedHeightClassName={TILE_CARD_HEIGHT}
          title={tileTitle("chart:modelBreakdown")}
        >
          {chartAvailability("chart:modelBreakdown") ?? (
            <CategoryBarChart
              data={NO_CATEGORIES}
              emptyMessage="No model cost yet"
              horizontal
            />
          )}
        </DashboardCard>
        <DashboardCard
          description="Merged pull requests by repository"
          fixedHeightClassName={TILE_CARD_HEIGHT}
          title={tileTitle(INSIGHTS_PR_BY_REPO_CHART_TILE_ID)}
        >
          {chartAvailability(INSIGHTS_PR_BY_REPO_CHART_TILE_ID) ?? (
            <CategoryBarChart
              data={NO_CATEGORIES}
              emptyMessage="No merged PRs yet"
              horizontal
            />
          )}
        </DashboardCard>
      </div>
    </div>
  );
}

function tileAvailability({
  getTileAvailability,
  tileId,
}: {
  getTileAvailability?: (tile: TileDescriptor) => InsightsTileAvailability;
  tileId: string;
}): InsightsTileAvailability | undefined {
  const tile = getTile(tileId);
  return tile ? getTileAvailability?.(tile) : undefined;
}

function EmptyMetricCard({
  detail,
  getTileAvailability,
  githubConnect,
  tileId,
}: {
  detail: string;
  getTileAvailability?: (tile: TileDescriptor) => InsightsTileAvailability;
  githubConnect?: GitHubConnectTarget;
  tileId: string;
}) {
  const tileTitle = useTileTitle();
  const availabilityDetail = renderTileAvailabilityDetail({
    availability: tileAvailability({ getTileAvailability, tileId }),
    githubConnect,
    withSupportingCopy: true,
  });
  if (availabilityDetail) {
    return (
      <MetricCard
        className={DASHBOARD_METRIC_CARD_CLASS_NAME}
        detail={availabilityDetail}
        label={tileTitle(tileId)}
        value={null}
      />
    );
  }
  return (
    <MetricCard
      className={DASHBOARD_METRIC_CARD_CLASS_NAME}
      detail={detail}
      label={tileTitle(tileId)}
      value={null}
    />
  );
}

function useTileTitle(): (tileId: string) => string {
  return useCallback((tileId: string): string => {
    const tile = getTile(tileId);
    if (!tile) {
      return tileId;
    }
    return resolveTileVocabulary(tile).title;
  }, []);
}
