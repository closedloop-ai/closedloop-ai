"use client";

import { BranchKpiState } from "@repo/api/src/types/branch";
import type { CategoryBucket } from "@repo/api/src/types/insights";
import {
  InsightsSection,
  InsightsTileAvailabilityState,
  KpiFormat,
} from "@repo/api/src/types/insights";
import { TOKENS_PER_LOC_LABEL } from "@repo/api/src/types/insights-loc-terminology-flag";
import type { GitHubConnectTarget } from "@repo/app/github/lib/github-connect-target";
import type { InsightsSectionData } from "@repo/app/insights/components/tile-content";
import {
  formatKpiTileValue,
  formatKpiValue,
  formatNumber,
} from "@repo/app/insights/lib/format";
import { formatTokensPerLoc } from "@repo/app/shared/lib/format-utils";
import { METRIC_CARD_NO_DATA_LABEL } from "@repo/design-system/components/ui/primitives/metric-card";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import type { ReactNode } from "react";
import type { InsightsTileAvailability } from "../../lib/tile-availability";
import {
  getTile,
  INSIGHTS_KLOC_KPI_TILE_ID,
  INSIGHTS_MERGED_KPI_TILE_ID,
  INSIGHTS_PR_BY_REPO_CHART_TILE_ID,
  type TileDescriptor,
} from "../../lib/tile-catalog";
import { renderTileAvailabilityDetail } from "../insights-tile";
import { DashboardCard } from "./dashboard-card";
import {
  DashboardRowUpdatingNotice,
  MIXED_SELECTION_DESCRIPTION,
  useDebouncedVisibility,
} from "./dashboard-refreshing";
import { OverviewMetric } from "./overview-metric";

const PERCENT = 100;
const NO_VALUE = "—";
const NOT_MEASURED_DETAIL = "Not measured yet";
const AI_IMPACT_CARD_TITLE = "AI Impact";
const AI_IMPACT_CARD_DESCRIPTION =
  "How estimated cost translates into shipped value";

export type AiImpactSectionUnread = Partial<Record<InsightsSection, boolean>>;

export const AiImpactMetricKey = {
  CostPerPr: "cost-per-pr",
  TokensPerKloc: "tokens-per-kloc",
  TopModel: "top-model",
  TopRepo: "top-repo",
} as const;
export type AiImpactMetricKey =
  (typeof AiImpactMetricKey)[keyof typeof AiImpactMetricKey];

export type AiImpactMetric = {
  key: AiImpactMetricKey;
  label: string;
  value: string;
  detail: string;
};

function kpiValue(
  sections: InsightsSectionData,
  section: InsightsSection,
  key: string
): number | undefined {
  return (
    sections[section]?.kpis?.find((kpi) => kpi.key === key)?.value ?? undefined
  );
}

function topBucket(
  buckets: CategoryBucket[] | undefined
): { bucket: CategoryBucket; total: number } | undefined {
  if (!buckets?.length) {
    return undefined;
  }
  let top = buckets[0];
  let total = 0;
  for (const bucket of buckets) {
    total += bucket.value;
    if (bucket.value > top.value) {
      top = bucket;
    }
  }
  return top.value > 0 ? { bucket: top, total } : undefined;
}

export const AiImpactVolumeVocabulary = {
  Kloc: {
    label: "Tokens per KLOC",
    detail: "Tokens ÷ thousands of lines merged",
    volumeKpiKey: "mergedKloc",
    formatValue: (value: number) => formatKpiValue(value, KpiFormat.Tokens),
  },
  Loc: {
    label: TOKENS_PER_LOC_LABEL,
    detail: "Tokens ÷ merged LOC",
    volumeKpiKey: "mergedLoc",
    formatValue: formatTokensPerLoc,
  },
} as const;
export type AiImpactVolumeVocabulary =
  (typeof AiImpactVolumeVocabulary)[keyof typeof AiImpactVolumeVocabulary];

export function deriveAiImpact(
  sections: InsightsSectionData,
  vocabulary: AiImpactVolumeVocabulary = AiImpactVolumeVocabulary.Kloc,
  sectionUnread: AiImpactSectionUnread = {}
): AiImpactMetric[] {
  const cost = kpiValue(sections, InsightsSection.Delivery, "cost");
  const mergedCount = kpiValue(
    sections,
    InsightsSection.Delivery,
    "mergedCount"
  );
  const tokens = kpiValue(sections, InsightsSection.Agents, "tokens");
  const mergedVolume = kpiValue(
    sections,
    InsightsSection.Delivery,
    vocabulary.volumeKpiKey
  );
  const topModel = topBucket(
    sections[InsightsSection.Agents]?.charts?.modelBreakdown
  );
  const topRepo = topBucket(
    sections[InsightsSection.Delivery]?.charts?.prByRepo
  );

  return [
    {
      key: AiImpactMetricKey.CostPerPr,
      label: "Cost per merged PR",
      value:
        cost !== undefined && mergedCount
          ? formatKpiTileValue(cost / mergedCount, KpiFormat.Currency)
          : NO_VALUE,
      detail: "Estimated cost ÷ PRs shipped",
    },
    {
      key: AiImpactMetricKey.TokensPerKloc,
      label: vocabulary.label,
      value:
        tokens !== undefined && mergedVolume
          ? vocabulary.formatValue(tokens / mergedVolume)
          : NO_VALUE,
      detail: vocabulary.detail,
    },
    {
      key: AiImpactMetricKey.TopModel,
      label: "Top model by cost",
      value: topModel ? topModel.bucket.label : NO_VALUE,
      detail: topModel
        ? `${Math.round((topModel.bucket.value / topModel.total) * PERCENT)}% of cost`
        : emptyTopModelDetail(sectionUnread),
    },
    {
      key: AiImpactMetricKey.TopRepo,
      label: "Top repo by output",
      value: topRepo ? topRepo.bucket.label : NO_VALUE,
      detail: topRepo
        ? `${formatNumber(topRepo.bucket.value)} merged PRs`
        : emptyTopRepoDetail(sections, sectionUnread),
    },
  ];
}

export function AiImpactCard({
  sections,
  sectionUnread = {},
  stale = false,
  getTileAvailability,
  githubConnect,
}: {
  sections: InsightsSectionData;
  getTileAvailability?: (tile: TileDescriptor) => InsightsTileAvailability;
  githubConnect?: GitHubConnectTarget;
  sectionUnread?: AiImpactSectionUnread;
  stale?: boolean;
}) {
  const metrics = deriveAiImpact(
    sections,
    AiImpactVolumeVocabulary.Loc,
    sectionUnread
  );
  const disclosed = useDebouncedVisibility(stale);
  return (
    <DashboardCard
      description={AI_IMPACT_CARD_DESCRIPTION}
      notice={
        <DashboardRowUpdatingNotice
          className="px-4 sm:px-6"
          description={MIXED_SELECTION_DESCRIPTION}
          stale={disclosed}
        />
      }
      title={AI_IMPACT_CARD_TITLE}
    >
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {metrics.map((metric) => {
          const gatedDetail = gitHubTruthMetricDetail(
            metric.key,
            getTileAvailability,
            githubConnect
          );
          if (gatedDetail) {
            return (
              <OverviewMetric
                detail={gatedDetail}
                key={metric.key}
                label={metric.label}
                value={METRIC_CARD_NO_DATA_LABEL}
                valueMuted
              />
            );
          }
          return (
            <OverviewMetric
              detail={metric.detail}
              key={metric.key}
              label={metric.label}
              value={metric.value}
            />
          );
        })}
      </div>
    </DashboardCard>
  );
}

function emptyTopRepoDetail(
  sections: InsightsSectionData,
  sectionUnread: AiImpactSectionUnread
): string {
  if (sectionUnread[InsightsSection.Delivery] === true) {
    return NOT_MEASURED_DETAIL;
  }
  const availability =
    sections[InsightsSection.Delivery]?.tileAvailability?.[
      INSIGHTS_PR_BY_REPO_CHART_TILE_ID
    ];
  return availability === InsightsTileAvailabilityState.Unavailable
    ? NOT_MEASURED_DETAIL
    : "No merged PRs yet";
}

function emptyTopModelDetail(sectionUnread: AiImpactSectionUnread): string {
  return sectionUnread[InsightsSection.Agents] === true
    ? NOT_MEASURED_DETAIL
    : "No model cost yet";
}

export const AI_IMPACT_SECTIONS = [
  InsightsSection.Delivery,
  InsightsSection.Agents,
] as const;

export function isAiImpactStale(
  sectionStale: Record<InsightsSection, boolean>
): boolean {
  return AI_IMPACT_SECTIONS.some((section) => sectionStale[section] === true);
}

const GITHUB_TRUTH_TILE_BY_METRIC: Readonly<
  Partial<Record<AiImpactMetricKey, string>>
> = {
  [AiImpactMetricKey.CostPerPr]: INSIGHTS_MERGED_KPI_TILE_ID,
  [AiImpactMetricKey.TokensPerKloc]: INSIGHTS_KLOC_KPI_TILE_ID,
  [AiImpactMetricKey.TopRepo]: INSIGHTS_PR_BY_REPO_CHART_TILE_ID,
};

function gitHubTruthMetricDetail(
  metricKey: AiImpactMetricKey,
  getTileAvailability:
    | ((tile: TileDescriptor) => InsightsTileAvailability)
    | undefined,
  githubConnect: GitHubConnectTarget | undefined
): ReactNode {
  const tileId = GITHUB_TRUTH_TILE_BY_METRIC[metricKey];
  const tile = tileId ? getTile(tileId) : undefined;
  if (!(tile && getTileAvailability)) {
    return null;
  }
  const availability = getTileAvailability(tile);
  if (availability?.state !== BranchKpiState.Gated) {
    return null;
  }
  return renderTileAvailabilityDetail({
    availability,
    githubConnect,
    withSupportingCopy: true,
  });
}

export function AiImpactCardLoading() {
  const metrics = deriveAiImpact(
    {},
    AiImpactVolumeVocabulary.Loc,
    AI_IMPACT_ALL_UNREAD
  );
  return (
    <DashboardCard
      description={AI_IMPACT_CARD_DESCRIPTION}
      title={AI_IMPACT_CARD_TITLE}
    >
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {metrics.map((metric) => (
          <div className="space-y-1" key={metric.key}>
            <p className="font-semibold text-[11px] text-muted-foreground uppercase tracking-[0.12em]">
              {metric.label}
            </p>
            <div className="flex h-8 items-center">
              <Skeleton className="h-6 w-20" />
            </div>
            <div className="flex h-5 items-center">
              <Skeleton className="h-3 w-32" />
            </div>
          </div>
        ))}
      </div>
    </DashboardCard>
  );
}

const AI_IMPACT_ALL_UNREAD: AiImpactSectionUnread = {
  [InsightsSection.Delivery]: true,
  [InsightsSection.Agents]: true,
};
