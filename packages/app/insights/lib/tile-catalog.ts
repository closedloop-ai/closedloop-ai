import { InsightsSection } from "@repo/api/src/types/insights";
import { MERGED_LOC_LABEL } from "@repo/api/src/types/insights-loc-terminology-flag";
import { TOTAL_ESTIMATED_COST_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import {
  InsightsKpiKey,
  KPI_METRIC_POLARITY,
} from "@repo/app/insights/lib/kpi-polarity";
import type { DonutSliceTexture } from "@repo/design-system/components/ui/donut-slice-textures";
import type { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";
import {
  SPEND_OUTCOME_COLORS,
  SPEND_OUTCOME_TEXTURE_MARK_COLORS,
  SPEND_OUTCOME_TEXTURES,
  SPEND_OUTCOME_ZERO_MESSAGE,
} from "./spend-outcome-palette";

export const TileKind = {
  Kpi: "kpi",
  CategoryBar: "category-bar",
  Donut: "donut",
  Heatmap: "heatmap",
  TimeSeries: "timeseries",
  TimeSeriesBar: "timeseries-bar",
  ReviewerTable: "reviewer-table",
} as const;
export type TileKind = (typeof TileKind)[keyof typeof TileKind];

export type TileGroupBy = {
  key: string;
  label: string;
};

export const TileGrouping = {
  Tool: "tool",
  EventType: "event-type",
} as const;
export type TileGrouping = (typeof TileGrouping)[keyof typeof TileGrouping];

type TileDescriptorBase = {
  id: string;
  section: InsightsSection;
  title: string;
  dataKey: string;
  metricKey: string;
  metricLabel: string;
  unitLabel?: string;
  groupBy?: TileGroupBy;
  horizontal?: boolean;
  showValueLabels?: boolean;
  infoKey?: string;
  colorByKey?: Readonly<Record<string, string>>;
  textureByKey?: Readonly<Record<string, DonutSliceTexture>>;
  textureMarkColorByKey?: Readonly<Record<string, string>>;
  showSharePercent?: boolean;
  zeroStateMessage?: string;
  grid: { w: number; h: number };
};

export type KpiTileDescriptor = TileDescriptorBase & {
  kind: typeof TileKind.Kpi;
  metricKey: InsightsKpiKey;
  polarity: MetricPolarity;
};

export type ChartTileDescriptor = TileDescriptorBase & {
  kind: Exclude<TileKind, typeof TileKind.Kpi>;
};

export type TileDescriptor = KpiTileDescriptor | ChartTileDescriptor;

const KPI_GRID = { w: 3, h: 2 } as const;
const CHART_GRID = { w: 6, h: 4 } as const;
const WIDE_GRID = { w: 12, h: 4 } as const;

function kpiTile(
  section: InsightsSection,
  key: InsightsKpiKey,
  title: string,
  metricLabel = title,
  unitLabel?: string
): KpiTileDescriptor {
  return {
    id: kpiTileId(key),
    section,
    title,
    kind: TileKind.Kpi,
    dataKey: key,
    metricKey: key,
    metricLabel,
    polarity: KPI_METRIC_POLARITY[key],
    ...(unitLabel ? { unitLabel } : {}),
    grid: KPI_GRID,
  };
}

function chartTile(
  input: Omit<ChartTileDescriptor, "grid"> & {
    wide?: boolean;
  }
): ChartTileDescriptor {
  return {
    ...input,
    grid: input.wide ? WIDE_GRID : CHART_GRID,
  };
}

export const INSIGHTS_TILES: TileDescriptor[] = [
  kpiTile(
    InsightsSection.Delivery,
    InsightsKpiKey.Merged,
    "Merged PRs",
    "Pull requests"
  ),
  kpiTile(
    InsightsSection.Delivery,
    InsightsKpiKey.Ttm,
    "Median time to merge",
    "Time to merge"
  ),
  kpiTile(
    InsightsSection.Delivery,
    InsightsKpiKey.Kloc,
    "KLOC merged",
    "KLOC merged",
    "KLOC"
  ),
  kpiTile(InsightsSection.Delivery, InsightsKpiKey.Cost, "Cost"),
  kpiTile(InsightsSection.Delivery, InsightsKpiKey.MergeRate, "Merge rate"),
  kpiTile(
    InsightsSection.Delivery,
    InsightsKpiKey.PrSize,
    "Median PR size",
    "Median PR size",
    "lines"
  ),
  chartTile({
    id: "chart:klocTrend",
    section: InsightsSection.Delivery,
    title: "KLOC merged over time",
    kind: TileKind.TimeSeries,
    dataKey: "klocTrend",
    metricKey: "kloc",
    metricLabel: "KLOC merged",
    groupBy: { key: "date", label: "Date" },
    infoKey: "chart:klocTrend",
    wide: true,
  }),
  chartTile({
    id: "chart:klocTrend:bar",
    section: InsightsSection.Delivery,
    title: "KLOC merged by day",
    kind: TileKind.TimeSeriesBar,
    dataKey: "klocTrend",
    metricKey: "kloc",
    metricLabel: "KLOC merged",
    groupBy: { key: "date", label: "Date" },
    infoKey: "chart:klocTrend",
    wide: true,
  }),
  chartTile({
    id: "chart:klocTrend:heatmap",
    section: InsightsSection.Delivery,
    title: "KLOC merged heatmap",
    kind: TileKind.Heatmap,
    dataKey: "klocTrend",
    metricKey: "kloc",
    metricLabel: "KLOC merged",
    groupBy: { key: "date", label: "Date" },
    infoKey: "chart:klocTrend",
    wide: true,
  }),
  chartTile({
    id: "chart:prTrend",
    section: InsightsSection.Delivery,
    title: "PR throughput",
    kind: TileKind.TimeSeries,
    dataKey: "prTrend",
    metricKey: "merged",
    metricLabel: "Pull requests",
    groupBy: { key: "date", label: "Date" },
    infoKey: "chart:prTrend",
    wide: true,
  }),
  chartTile({
    id: "chart:prTrend:heatmap",
    section: InsightsSection.Delivery,
    title: "PR activity heatmap",
    kind: TileKind.Heatmap,
    dataKey: "prTrend",
    metricKey: "merged",
    metricLabel: "Pull requests",
    groupBy: { key: "date", label: "Date" },
    infoKey: "chart:prTrend",
    wide: true,
  }),
  chartTile({
    id: "chart:prTrend:bar",
    section: InsightsSection.Delivery,
    title: "PR throughput by day",
    kind: TileKind.TimeSeriesBar,
    dataKey: "prTrend",
    metricKey: "merged",
    metricLabel: "Pull requests",
    groupBy: { key: "date", label: "Date" },
    infoKey: "chart:prTrend",
    wide: true,
  }),
  chartTile({
    id: "chart:prByRepo",
    section: InsightsSection.Delivery,
    title: "Merged PRs by repository",
    kind: TileKind.CategoryBar,
    dataKey: "prByRepo",
    metricKey: "merged",
    metricLabel: "Pull requests",
    groupBy: { key: "repo", label: "Repository" },
    horizontal: true,
    infoKey: "chart:prByRepo",
  }),
  chartTile({
    id: "chart:prByRepo:donut",
    section: InsightsSection.Delivery,
    title: "PR share by repository",
    kind: TileKind.Donut,
    dataKey: "prByRepo",
    metricKey: "merged",
    metricLabel: "Pull requests",
    groupBy: { key: "repo", label: "Repository" },
    infoKey: "chart:prByRepo",
  }),
  chartTile({
    id: "chart:prByState",
    section: InsightsSection.Delivery,
    title: "PR distribution",
    kind: TileKind.CategoryBar,
    dataKey: "prByState",
    metricKey: "merged",
    metricLabel: "Pull requests",
    groupBy: { key: "state", label: "State" },
    infoKey: "chart:prByState",
  }),
  chartTile({
    id: "chart:prByState:donut",
    section: InsightsSection.Delivery,
    title: "PR distribution",
    kind: TileKind.Donut,
    dataKey: "prByState",
    metricKey: "merged",
    metricLabel: "Pull requests",
    groupBy: { key: "state", label: "State" },
    infoKey: "chart:prByState",
  }),
  chartTile({
    id: "chart:checkStatus",
    section: InsightsSection.Delivery,
    title: "Check status",
    kind: TileKind.Donut,
    dataKey: "checkStatus",
    metricKey: "merged",
    metricLabel: "Pull requests",
    groupBy: { key: "check-status", label: "Check status" },
    infoKey: "chart:checkStatus",
  }),
  chartTile({
    id: "chart:checkStatus:bar",
    section: InsightsSection.Delivery,
    title: "Check status",
    kind: TileKind.CategoryBar,
    dataKey: "checkStatus",
    metricKey: "merged",
    metricLabel: "Pull requests",
    groupBy: { key: "check-status", label: "Check status" },
    infoKey: "chart:checkStatus",
  }),
  chartTile({
    id: "chart:branchesWithoutPr",
    section: InsightsSection.Delivery,
    title: "Branch coverage",
    kind: TileKind.CategoryBar,
    dataKey: "branchesWithoutPr",
    metricKey: "merged",
    metricLabel: "Pull requests",
    groupBy: { key: "branch-coverage", label: "Branch coverage" },
    infoKey: "chart:branchesWithoutPr",
  }),
  chartTile({
    id: "chart:branchesWithoutPr:donut",
    section: InsightsSection.Delivery,
    title: "Branch coverage",
    kind: TileKind.Donut,
    dataKey: "branchesWithoutPr",
    metricKey: "merged",
    metricLabel: "Pull requests",
    groupBy: { key: "branch-coverage", label: "Branch coverage" },
    infoKey: "chart:branchesWithoutPr",
  }),
  chartTile({
    id: "chart:meanTimeToMerge",
    section: InsightsSection.Delivery,
    title: "Time to merge",
    kind: TileKind.CategoryBar,
    dataKey: "meanTimeToMerge",
    metricKey: "ttm",
    metricLabel: "Time to merge",
    groupBy: { key: "duration", label: "Duration bucket" },
    infoKey: "chart:meanTimeToMerge",
  }),
  chartTile({
    id: "chart:meanTimeToMerge:donut",
    section: InsightsSection.Delivery,
    title: "Time to merge",
    kind: TileKind.Donut,
    dataKey: "meanTimeToMerge",
    metricKey: "ttm",
    metricLabel: "Time to merge",
    groupBy: { key: "duration", label: "Duration bucket" },
    infoKey: "chart:meanTimeToMerge",
  }),
  chartTile({
    id: "chart:branchLifespan",
    section: InsightsSection.Delivery,
    title: "Branch lifespan",
    kind: TileKind.CategoryBar,
    dataKey: "branchLifespan",
    metricKey: "ttm",
    metricLabel: "Time to merge",
    groupBy: { key: "branch-age", label: "Branch age" },
    infoKey: "chart:branchLifespan",
  }),
  chartTile({
    id: "chart:branchLifespan:donut",
    section: InsightsSection.Delivery,
    title: "Branch lifespan",
    kind: TileKind.Donut,
    dataKey: "branchLifespan",
    metricKey: "ttm",
    metricLabel: "Time to merge",
    groupBy: { key: "branch-age", label: "Branch age" },
    infoKey: "chart:branchLifespan",
  }),

  kpiTile(InsightsSection.Utilization, InsightsKpiKey.Sessions, "Sessions"),
  kpiTile(InsightsSection.Utilization, InsightsKpiKey.Runtime, "Agent runtime"),
  kpiTile(
    InsightsSection.Utilization,
    InsightsKpiKey.Backlog,
    "Review backlog"
  ),
  kpiTile(InsightsSection.Utilization, InsightsKpiKey.Events, "Events"),
  chartTile({
    id: "chart:eventActivity",
    section: InsightsSection.Utilization,
    title: "Session activity",
    kind: TileKind.TimeSeries,
    dataKey: "eventActivity",
    metricKey: "sessions",
    metricLabel: "Sessions",
    groupBy: { key: "date", label: "Date" },
    infoKey: "chart:eventActivity",
    wide: true,
  }),
  chartTile({
    id: "chart:eventActivity:heatmap",
    section: InsightsSection.Utilization,
    title: "Session activity heatmap",
    kind: TileKind.Heatmap,
    dataKey: "eventActivity",
    metricKey: "sessions",
    metricLabel: "Sessions",
    groupBy: { key: "date", label: "Date" },
    infoKey: "chart:eventActivity",
    wide: true,
  }),
  chartTile({
    id: "chart:eventActivity:bar",
    section: InsightsSection.Utilization,
    title: "Sessions by day",
    kind: TileKind.TimeSeriesBar,
    dataKey: "eventActivity",
    metricKey: "sessions",
    metricLabel: "Sessions",
    groupBy: { key: "date", label: "Date" },
    infoKey: "chart:eventActivity",
    wide: true,
  }),
  chartTile({
    id: "chart:eventVolume",
    section: InsightsSection.Utilization,
    title: "Events over time",
    kind: TileKind.TimeSeries,
    dataKey: "eventVolume",
    metricKey: "events",
    metricLabel: "Events",
    groupBy: { key: "date", label: "Date" },
    infoKey: "chart:eventVolume",
    wide: true,
  }),
  chartTile({
    id: "chart:eventVolume:bar",
    section: InsightsSection.Utilization,
    title: "Events by day",
    kind: TileKind.TimeSeriesBar,
    dataKey: "eventVolume",
    metricKey: "events",
    metricLabel: "Events",
    groupBy: { key: "date", label: "Date" },
    infoKey: "chart:eventVolume",
    wide: true,
  }),
  chartTile({
    id: "chart:eventVolume:heatmap",
    section: InsightsSection.Utilization,
    title: "Activity heatmap",
    kind: TileKind.Heatmap,
    dataKey: "eventVolume",
    metricKey: "events",
    metricLabel: "Events",
    groupBy: { key: "date", label: "Date" },
    infoKey: "chart:eventVolume",
    wide: true,
  }),
  chartTile({
    id: "chart:eventsByType",
    section: InsightsSection.Utilization,
    title: "Events by type",
    kind: TileKind.Donut,
    dataKey: "eventsByType",
    metricKey: "events",
    metricLabel: "Events",
    groupBy: { key: TileGrouping.EventType, label: "Event type" },
    infoKey: "chart:eventsByType",
  }),
  chartTile({
    id: "chart:eventsByType:bar",
    section: InsightsSection.Utilization,
    title: "Events by type",
    kind: TileKind.CategoryBar,
    dataKey: "eventsByType",
    metricKey: "events",
    metricLabel: "Events",
    groupBy: { key: TileGrouping.EventType, label: "Event type" },
    horizontal: true,
    infoKey: "chart:eventsByType:bar",
  }),
  chartTile({
    id: "chart:userBreakdown",
    section: InsightsSection.Utilization,
    title: "Sessions by operator",
    kind: TileKind.CategoryBar,
    dataKey: "userBreakdown",
    metricKey: "sessions",
    metricLabel: "Sessions",
    groupBy: { key: "operator", label: "Operator" },
    horizontal: true,
    infoKey: "chart:userBreakdown",
  }),
  chartTile({
    id: "chart:userBreakdown:donut",
    section: InsightsSection.Utilization,
    title: "Session share by operator",
    kind: TileKind.Donut,
    dataKey: "userBreakdown",
    metricKey: "sessions",
    metricLabel: "Sessions",
    groupBy: { key: "operator", label: "Operator" },
    infoKey: "chart:userBreakdown",
  }),
  chartTile({
    id: "chart:reviewQueue",
    section: InsightsSection.Utilization,
    title: "Review queue",
    kind: TileKind.CategoryBar,
    dataKey: "reviewQueue",
    metricKey: "backlog",
    metricLabel: "Review backlog",
    groupBy: { key: "queue-state", label: "Queue state" },
    infoKey: "chart:reviewQueue",
  }),
  chartTile({
    id: "chart:reviewQueue:donut",
    section: InsightsSection.Utilization,
    title: "Review queue",
    kind: TileKind.Donut,
    dataKey: "reviewQueue",
    metricKey: "backlog",
    metricLabel: "Review backlog",
    groupBy: { key: "queue-state", label: "Queue state" },
    infoKey: "chart:reviewQueue",
  }),
  chartTile({
    id: "chart:reviewerLoad",
    section: InsightsSection.Utilization,
    title: "Reviewer load",
    kind: TileKind.ReviewerTable,
    dataKey: "reviewerLoad",
    metricKey: "backlog",
    metricLabel: "Review backlog",
    groupBy: { key: "reviewer", label: "Reviewer" },
    infoKey: "chart:reviewerLoad",
  }),

  kpiTile(
    InsightsSection.Agents,
    InsightsKpiKey.Tokens,
    "Input + output tokens"
  ),
  kpiTile(InsightsSection.Agents, InsightsKpiKey.InputTokens, "Input tokens"),
  kpiTile(InsightsSection.Agents, InsightsKpiKey.OutputTokens, "Output tokens"),
  kpiTile(InsightsSection.Agents, InsightsKpiKey.CacheTokens, "Cache saved"),
  kpiTile(InsightsSection.Agents, InsightsKpiKey.Models, "Models in use"),
  kpiTile(InsightsSection.Agents, InsightsKpiKey.ToolRuns, "Tool runs"),
  chartTile({
    id: "chart:tokenDistribution",
    section: InsightsSection.Agents,
    title: "All tokens by class",
    kind: TileKind.Donut,
    dataKey: "tokenDistribution",
    metricKey: "tokens",
    metricLabel: "Tokens",
    groupBy: { key: "token-type", label: "Token type" },
    infoKey: "chart:tokenDistribution",
  }),
  chartTile({
    id: "chart:tokenDistribution:bar",
    section: InsightsSection.Agents,
    title: "All tokens by class",
    kind: TileKind.CategoryBar,
    dataKey: "tokenDistribution",
    metricKey: "tokens",
    metricLabel: "Tokens",
    groupBy: { key: "token-type", label: "Token type" },
    infoKey: "chart:tokenDistribution",
  }),
  chartTile({
    id: "chart:toolUsage",
    section: InsightsSection.Agents,
    title: "Tool usage",
    kind: TileKind.CategoryBar,
    dataKey: "toolUsage",
    metricKey: "tool-runs",
    metricLabel: "Tool runs",
    groupBy: { key: TileGrouping.Tool, label: "Tool" },
    horizontal: true,
    infoKey: "chart:toolUsage",
    wide: true,
  }),
  chartTile({
    id: "chart:toolUsage:donut",
    section: InsightsSection.Agents,
    title: "Tool usage share",
    kind: TileKind.Donut,
    dataKey: "toolUsage",
    metricKey: "tool-runs",
    metricLabel: "Tool runs",
    groupBy: { key: TileGrouping.Tool, label: "Tool" },
    infoKey: "chart:toolUsage:donut",
  }),
  chartTile({
    id: "chart:agentsByStatus",
    section: InsightsSection.Agents,
    title: "Agents by status",
    kind: TileKind.Donut,
    dataKey: "agentsByStatus",
    metricKey: "tool-runs",
    metricLabel: "Agents",
    groupBy: { key: "status", label: "Status" },
    infoKey: "chart:agentsByStatus",
  }),
  chartTile({
    id: "chart:agentsByStatus:bar",
    section: InsightsSection.Agents,
    title: "Agents by status",
    kind: TileKind.CategoryBar,
    dataKey: "agentsByStatus",
    metricKey: "tool-runs",
    metricLabel: "Agents",
    groupBy: { key: "status", label: "Status" },
    infoKey: "chart:agentsByStatus",
  }),
  chartTile({
    id: "chart:agentsByType",
    section: InsightsSection.Agents,
    title: "Agent type distribution",
    kind: TileKind.CategoryBar,
    dataKey: "agentsByType",
    metricKey: "tool-runs",
    metricLabel: "Agents",
    groupBy: { key: "agent-type", label: "Agent type" },
    horizontal: true,
    infoKey: "chart:agentsByType",
  }),
  chartTile({
    id: "chart:agentsByType:donut",
    section: InsightsSection.Agents,
    title: "Agent type share",
    kind: TileKind.Donut,
    dataKey: "agentsByType",
    metricKey: "tool-runs",
    metricLabel: "Agents",
    groupBy: { key: "agent-type", label: "Agent type" },
    infoKey: "chart:agentsByType",
  }),
  chartTile({
    id: "chart:toolRunsOverTime",
    section: InsightsSection.Agents,
    title: "Tool runs over time",
    kind: TileKind.TimeSeries,
    dataKey: "toolRunsOverTime",
    metricKey: "tool-runs",
    metricLabel: "Tool runs",
    groupBy: { key: "date", label: "Date" },
    infoKey: "chart:toolRunsOverTime",
    wide: true,
  }),
  chartTile({
    id: "chart:toolRunsOverTime:bar",
    section: InsightsSection.Agents,
    title: "Tool runs by day",
    kind: TileKind.TimeSeriesBar,
    dataKey: "toolRunsOverTime",
    metricKey: "tool-runs",
    metricLabel: "Tool runs",
    groupBy: { key: "date", label: "Date" },
    infoKey: "chart:toolRunsOverTime",
    wide: true,
  }),
  chartTile({
    id: "chart:toolRunsOverTime:heatmap",
    section: InsightsSection.Agents,
    title: "Tool runs heatmap",
    kind: TileKind.Heatmap,
    dataKey: "toolRunsOverTime",
    metricKey: "tool-runs",
    metricLabel: "Tool runs",
    groupBy: { key: "date", label: "Date" },
    infoKey: "chart:toolRunsOverTime",
    wide: true,
  }),
  chartTile({
    id: "chart:modelUsageOverTime",
    section: InsightsSection.Agents,
    title: "Model cost over time",
    kind: TileKind.TimeSeries,
    dataKey: "modelUsageOverTime",
    metricKey: "cost",
    metricLabel: "Cost",
    groupBy: { key: "model", label: "Model" },
    infoKey: "chart:modelUsageOverTime",
    wide: true,
  }),
  chartTile({
    id: "chart:modelUsageOverTime:bar",
    section: InsightsSection.Agents,
    title: "Model cost by day",
    kind: TileKind.TimeSeriesBar,
    dataKey: "modelUsageOverTime",
    metricKey: "cost",
    metricLabel: "Cost",
    groupBy: { key: "date", label: "Date" },
    infoKey: "chart:modelUsageOverTime",
    wide: true,
  }),
  chartTile({
    id: "chart:modelUsageOverTime:heatmap",
    section: InsightsSection.Agents,
    title: "Model cost heatmap",
    kind: TileKind.Heatmap,
    dataKey: "modelUsageOverTime",
    metricKey: "cost",
    metricLabel: "Cost",
    groupBy: { key: "date", label: "Date" },
    infoKey: "chart:modelUsageOverTime",
    wide: true,
  }),
  chartTile({
    id: "chart:modelBreakdown",
    section: InsightsSection.Agents,
    title: "Cost by model",
    kind: TileKind.CategoryBar,
    dataKey: "modelBreakdown",
    metricKey: "cost",
    metricLabel: "Cost",
    groupBy: { key: "model", label: "Model" },
    horizontal: true,
    showValueLabels: true,
    infoKey: "chart:modelBreakdown",
  }),
  chartTile({
    id: "chart:modelBreakdown:models",
    section: InsightsSection.Agents,
    title: "Models in use",
    kind: TileKind.CategoryBar,
    dataKey: "modelBreakdown",
    metricKey: "models",
    metricLabel: "Models in use",
    groupBy: { key: "model", label: "Model" },
    horizontal: true,
    infoKey: "chart:modelBreakdown",
  }),
  chartTile({
    id: "chart:modelBreakdown:donut",
    section: InsightsSection.Agents,
    title: "Cost share by model",
    kind: TileKind.Donut,
    dataKey: "modelBreakdown",
    metricKey: "cost",
    metricLabel: "Cost",
    groupBy: { key: "model", label: "Model" },
    infoKey: "chart:modelBreakdown",
  }),
  chartTile({
    id: "chart:modelBreakdown:models:donut",
    section: InsightsSection.Agents,
    title: "Models in use",
    kind: TileKind.Donut,
    dataKey: "modelBreakdown",
    metricKey: "models",
    metricLabel: "Models in use",
    groupBy: { key: "model", label: "Model" },
    infoKey: "chart:modelBreakdown",
  }),
  chartTile({
    id: "chart:spendByOutcome",
    section: InsightsSection.Agents,
    title: "Spend by session outcome",
    kind: TileKind.CategoryBar,
    dataKey: "spendByOutcome",
    metricKey: "cost",
    metricLabel: "Spend",
    groupBy: { key: "outcome", label: "Session outcome" },
    horizontal: true,
    showValueLabels: true,
    infoKey: "chart:spendByOutcome",
    colorByKey: SPEND_OUTCOME_COLORS,
    zeroStateMessage: SPEND_OUTCOME_ZERO_MESSAGE,
  }),
  chartTile({
    id: "chart:spendByOutcome:donut",
    section: InsightsSection.Agents,
    title: "Spend share by session outcome",
    kind: TileKind.Donut,
    dataKey: "spendByOutcome",
    metricKey: "cost",
    metricLabel: "Spend",
    groupBy: { key: "outcome", label: "Session outcome" },
    infoKey: "chart:spendByOutcome",
    colorByKey: SPEND_OUTCOME_COLORS,
    textureByKey: SPEND_OUTCOME_TEXTURES,
    textureMarkColorByKey: SPEND_OUTCOME_TEXTURE_MARK_COLORS,
    showSharePercent: true,
    zeroStateMessage: SPEND_OUTCOME_ZERO_MESSAGE,
  }),
];

export function isKpiTile(tile: TileDescriptor): tile is KpiTileDescriptor {
  return tile.kind === TileKind.Kpi;
}

export function getSectionTiles(section: InsightsSection): TileDescriptor[] {
  return INSIGHTS_TILES.filter((tile) => tile.section === section);
}

export function getTile(id: string): TileDescriptor | undefined {
  return INSIGHTS_TILES.find((tile) => tile.id === id);
}

export const REMOVED_DASHBOARD_TILE_IDS = {
  SessionsByStatus: "chart:sessionsByStatus",
  SessionsByStatusBar: "chart:sessionsByStatus:bar",
} as const;

export const DEFAULT_DASHBOARD_TILE_IDS: string[] = [
  "kpi:tokens",
  "kpi:input-tokens",
  "kpi:output-tokens",
  "kpi:cache-tokens",
  "kpi:sessions",
  "kpi:events",
  "kpi:tool-runs",
  "kpi:merged",
  "chart:tokenDistribution",
  "chart:agentsByStatus",
  "chart:eventsByType",
  "chart:eventVolume:heatmap",
  "chart:agentsByType:donut",
  "chart:toolUsage:donut",
  "chart:modelBreakdown:donut",
  "chart:modelUsageOverTime",
  "chart:prTrend",
  "chart:prByRepo",
];

function kpiTileId(key: InsightsKpiKey): string {
  return `kpi:${key}`;
}

type TileVocabulary = {
  title: string;
  metricLabel: string;
  dataKey: string;
  metricKey: InsightsKpiKey;
};

const LOC_TERMINOLOGY_VOCABULARY: Readonly<Record<string, TileVocabulary>> = {
  [kpiTileId(InsightsKpiKey.Kloc)]: {
    title: MERGED_LOC_LABEL,
    metricLabel: MERGED_LOC_LABEL,
    dataKey: InsightsKpiKey.Loc,
    metricKey: InsightsKpiKey.Loc,
  },
  "chart:klocTrend": {
    title: "Merged LOC over time",
    metricLabel: MERGED_LOC_LABEL,
    dataKey: "locTrend",
    metricKey: InsightsKpiKey.Loc,
  },
  "chart:klocTrend:bar": {
    title: "Merged LOC by day",
    metricLabel: MERGED_LOC_LABEL,
    dataKey: "locTrend",
    metricKey: InsightsKpiKey.Loc,
  },
  "chart:klocTrend:heatmap": {
    title: "Merged LOC heatmap",
    metricLabel: MERGED_LOC_LABEL,
    dataKey: "locTrend",
    metricKey: InsightsKpiKey.Loc,
  },
};

export function resolveTileVocabulary(tile: TileDescriptor): TileDescriptor {
  const vocabulary = LOC_TERMINOLOGY_VOCABULARY[tile.id];
  if (vocabulary === undefined) {
    return tile;
  }
  if (isKpiTile(tile)) {
    return {
      ...tile,
      title: vocabulary.title,
      metricLabel: vocabulary.metricLabel,
      dataKey: vocabulary.dataKey,
      metricKey: vocabulary.metricKey,
      polarity: KPI_METRIC_POLARITY[vocabulary.metricKey],
      unitLabel: undefined,
    };
  }
  return {
    ...tile,
    title: vocabulary.title,
    metricLabel: vocabulary.metricLabel,
    dataKey: vocabulary.dataKey,
    metricKey: vocabulary.metricKey,
  };
}

export const INSIGHTS_COST_KPI_TILE_ID = kpiTileId(InsightsKpiKey.Cost);

export const INSIGHTS_MERGED_KPI_TILE_ID = kpiTileId(InsightsKpiKey.Merged);
export const INSIGHTS_KLOC_KPI_TILE_ID = kpiTileId(InsightsKpiKey.Kloc);
export const INSIGHTS_PR_SIZE_KPI_TILE_ID = kpiTileId(InsightsKpiKey.PrSize);
export const INSIGHTS_PR_BY_REPO_CHART_TILE_ID = "chart:prByRepo";
export const INSIGHTS_PR_BY_REPO_DONUT_TILE_ID = "chart:prByRepo:donut";

export const TOTAL_ESTIMATED_COST_METRIC_LABEL_OVERRIDES: Readonly<
  Record<string, string>
> = { [InsightsKpiKey.Cost]: TOTAL_ESTIMATED_COST_LABEL };
