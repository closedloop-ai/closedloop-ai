export const INSIGHTS_FEATURE_FLAG_KEY = "insights" as const;

export const InsightsPeriod = {
  Week: "7",
  Month: "30",
  Quarter: "90",
  All: "all",
} as const;
export type InsightsPeriod =
  (typeof InsightsPeriod)[keyof typeof InsightsPeriod];

export const INSIGHTS_PERIOD_OPTIONS = [
  InsightsPeriod.Week,
  InsightsPeriod.Month,
  InsightsPeriod.Quarter,
  InsightsPeriod.All,
] as const;

export const InsightsSection = {
  Delivery: "delivery",
  Utilization: "utilization",
  Agents: "agents",
} as const;
export type InsightsSection =
  (typeof InsightsSection)[keyof typeof InsightsSection];

export const INSIGHTS_SECTION_OPTIONS = [
  InsightsSection.Delivery,
  InsightsSection.Utilization,
  InsightsSection.Agents,
] as const;

export const InsightsScope = {
  Me: "me",
  Org: "org",
  Team: "team",
} as const;
export type InsightsScope = (typeof InsightsScope)[keyof typeof InsightsScope];

export const INSIGHTS_SCOPE_OPTIONS = [
  InsightsScope.Me,
  InsightsScope.Org,
  InsightsScope.Team,
] as const;

export const KpiFormat = {
  Number: "number",
  Currency: "currency",
  Percent: "percent",
  Duration: "duration",
  Tokens: "tokens",
} as const;
export type KpiFormat = (typeof KpiFormat)[keyof typeof KpiFormat];

export const InsightsTileAvailabilityState = {
  Available: "available",
  Gated: "gated",
  Unavailable: "unavailable",
} as const;
export type InsightsTileAvailabilityState =
  (typeof InsightsTileAvailabilityState)[keyof typeof InsightsTileAvailabilityState];

export type InsightsTileAvailabilityMap = Record<
  string,
  InsightsTileAvailabilityState
>;

export const InsightsGitHubProvenanceState = {
  Active: "active",
  Disconnected: "disconnected",
} as const;
export type InsightsGitHubProvenanceState =
  (typeof InsightsGitHubProvenanceState)[keyof typeof InsightsGitHubProvenanceState];

export type InsightsGitHubProvenance = {
  state: InsightsGitHubProvenanceState;
  checkedAt: string;
};

export const KpiDeltaBasis = {
  Computed: "computed",
  NotComputed: "not_computed",
} as const;
export type KpiDeltaBasis = (typeof KpiDeltaBasis)[keyof typeof KpiDeltaBasis];

export type KpiStat = {
  key: string;
  label: string;
  value: number | null;
  format: KpiFormat;
  sub: string;
  deltaPct: number | null;
  deltaBasis?: KpiDeltaBasis;
  internal?: boolean;
};

export function kpi(
  key: string,
  label: string,
  value: number | null,
  format: KpiFormat,
  sub: string,
  internal = false
): KpiStat {
  return buildKpi(
    { key, label, value, format, sub, deltaPct: null, internal },
    KpiDeltaBasis.NotComputed
  );
}

export function comparableKpi(
  key: string,
  label: string,
  value: number | null,
  format: KpiFormat,
  sub: string,
  deltaPct: number | null,
  internal = false
): KpiStat {
  return buildKpi(
    { key, label, value, format, sub, deltaPct, internal },
    KpiDeltaBasis.Computed
  );
}

function buildKpi(
  fields: Omit<KpiStat, "deltaBasis"> & { internal: boolean },
  deltaBasis: KpiDeltaBasis
): KpiStat {
  const { internal, ...rest } = fields;
  return internal ? { ...rest, deltaBasis, internal } : { ...rest, deltaBasis };
}

const PERCENT_SCALE = 100;

export const NEAR_ZERO_DELTA_BASE = 0.99;

export const MAX_DELTA_PCT = 999;

export function pctDelta(current: number, prior: number): number | null {
  if (!(Number.isFinite(current) && Number.isFinite(prior))) {
    return null;
  }
  if (Math.abs(prior) < NEAR_ZERO_DELTA_BASE) {
    return null;
  }
  const raw = Math.round(((current - prior) / prior) * PERCENT_SCALE);
  if (Math.abs(raw) >= MAX_DELTA_PCT) {
    return null;
  }
  return raw;
}

export function isDeltaCapped(deltaPct: number | null): boolean {
  return deltaPct !== null && Math.abs(deltaPct) >= MAX_DELTA_PCT;
}

export function formatDeltaPct(deltaPct: number | null): string | null {
  if (deltaPct === null) {
    return null;
  }
  if (isDeltaCapped(deltaPct)) {
    return deltaPct >= 0 ? `>${MAX_DELTA_PCT}%` : `<-${MAX_DELTA_PCT}%`;
  }
  const sign = deltaPct > 0 ? "+" : "";
  return `${sign}${deltaPct}%`;
}

export const INSIGHTS_USER_BREAKDOWN_ROW_CAP = 50;

export type CategoryBucket = {
  key: string;
  label: string;
  value: number;
  population?: CategoryPopulation;
};

const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;

type HistogramBucketSpec = {
  key: string;
  label: string;
  max: number;
};

const TTM_HISTOGRAM_BUCKETS: readonly HistogramBucketSpec[] = [
  { key: "lt4h", label: "< 4h", max: 4 * MS_PER_HOUR },
  { key: "4to12h", label: "4–12h", max: 12 * MS_PER_HOUR },
  { key: "12to24h", label: "12–24h", max: MS_PER_DAY },
  { key: "1to3d", label: "1–3d", max: 3 * MS_PER_DAY },
  { key: "gt3d", label: "> 3d", max: Number.POSITIVE_INFINITY },
];

const LIFESPAN_HISTOGRAM_BUCKETS: readonly HistogramBucketSpec[] = [
  { key: "short", label: "Short-lived (< 1d)", max: MS_PER_DAY },
  { key: "med", label: "Medium (1–7d)", max: 7 * MS_PER_DAY },
  { key: "long", label: "Long-lived (> 7d)", max: Number.POSITIVE_INFINITY },
];

function histogram(
  values: number[],
  buckets: readonly HistogramBucketSpec[]
): CategoryBucket[] {
  const counts = buckets.map((b) => ({ ...b, value: 0 }));
  for (const value of values) {
    const bucket = counts.find((b) => value < b.max);
    if (bucket) {
      bucket.value += 1;
    }
  }
  return counts.map(({ key, label, value }) => ({ key, label, value }));
}

export function ttmHistogram(ttms: number[]): CategoryBucket[] {
  return histogram(ttms, TTM_HISTOGRAM_BUCKETS);
}

export function lifespanHistogram(lifespans: number[]): CategoryBucket[] {
  return histogram(lifespans, LIFESPAN_HISTOGRAM_BUCKETS);
}

export type DonutSlice = {
  key: string;
  label: string;
  value: number;
};

export type TimeSeriesSeries = {
  key: string;
  label: string;
};

export type TimeSeriesPoint = {
  date: string;
  values: Record<string, number | null>;
};

export type TimeSeries = {
  series: TimeSeriesSeries[];
  points: TimeSeriesPoint[];
};

export type ReviewerRow = {
  reviewer: string;
  reviewed: number;
  approved: number;
  medianWaitMs: number | null;
};

export type DeliveryInsightsResponse = {
  kpis: KpiStat[];
  tileAvailability?: InsightsTileAvailabilityMap;
  githubProvenance?: InsightsGitHubProvenance;
  charts: {
    prTrend: TimeSeries;
    klocTrend?: TimeSeries;
    locTrend?: TimeSeries;
    prByRepo: CategoryBucket[];
    meanTimeToMerge: CategoryBucket[];
    prByState: CategoryBucket[];
    checkStatus?: DonutSlice[];
    branchLifespan: CategoryBucket[];
    branchesWithoutPr: CategoryBucket[];
  };
};

export type ActivityHeatmapCell = {
  day: string;
  hour: number;
  human: number;
  agent: number;
};

export type ActivityHeatmap = {
  days: string[];
  cells: ActivityHeatmapCell[];
};

export type UtilizationInsightsResponse = {
  kpis: KpiStat[];
  tileAvailability?: InsightsTileAvailabilityMap;
  githubProvenance?: InsightsGitHubProvenance;
  charts: {
    eventActivity: TimeSeries;
    activityHeatmap?: ActivityHeatmap;
    eventVolume?: TimeSeries;
    eventsByType?: CategoryBucket[];
    sessionsByStatus?: CategoryBucket[];
    userBreakdown?: CategoryBucket[];
    reviewerLoad?: ReviewerRow[];
    reviewQueue: CategoryBucket[];
  };
};

export type AgentPipelineNode = {
  subagentType: string;
  total: number;
  completed: number;
  errors: number;
  sessions: number;
  successRate: number;
  avgDuration: number | null;
  trend: number[];
};

export type AgentPipelineEdge = {
  source: string;
  target: string;
  weight: number;
};

export type AgentPipelineGraphData = {
  nodes: AgentPipelineNode[];
  edges: AgentPipelineEdge[];
};

export type AgentsInsightsResponse = {
  kpis: KpiStat[];
  tileAvailability?: InsightsTileAvailabilityMap;
  charts: {
    modelUsageOverTime: TimeSeries;
    modelTokensOverTime?: TimeSeries;
    modelBreakdown: CategoryBucket[];
    tokenDistribution?: CategoryBucket[];
    toolUsage?: CategoryBucket[];
    agentsByStatus?: CategoryBucket[];
    agentsByType?: CategoryBucket[];
    toolRunsOverTime?: TimeSeries;
    autonomyTrend?: TimeSeries;
    agentPipeline?: AgentPipelineGraphData;
    frustrationTrend?: TimeSeries;
    spendByOutcome?: CategoryBucket[];
  };
};

export const COST_KPI_SUB =
  "estimated cost in range, including subscription-covered usage";

export const SpendOutcome = {
  Clean: "clean",
  Errored: "errored",
  Running: "running",
  Unknown: "unknown",
} as const;
export type SpendOutcome = (typeof SpendOutcome)[keyof typeof SpendOutcome];

export const SPEND_OUTCOME_LABELS: Record<ClassifiedSpendOutcome, string> = {
  [SpendOutcome.Clean]: "Ended clean",
  [SpendOutcome.Errored]: "Ended with error",
  [SpendOutcome.Unknown]: "Outcome unknown",
};

export const SPEND_OUTCOME_LABELS_WITH_RUNNING: Record<SpendOutcome, string> = {
  ...SPEND_OUTCOME_LABELS,
  [SpendOutcome.Running]: "Still running",
  [SpendOutcome.Unknown]: "Not recorded",
};

export type ClassifiedSpendOutcome = Exclude<
  SpendOutcome,
  typeof SpendOutcome.Running
>;

export const SPEND_OUTCOME_ORDER: readonly ClassifiedSpendOutcome[] = [
  SpendOutcome.Clean,
  SpendOutcome.Errored,
  SpendOutcome.Unknown,
];

export const SPEND_OUTCOME_ORDER_WITH_RUNNING: readonly SpendOutcome[] = [
  SpendOutcome.Clean,
  SpendOutcome.Errored,
  SpendOutcome.Running,
  SpendOutcome.Unknown,
];

export function outcomeForEndsWithError(
  endsWithError: boolean | null
): SpendOutcome {
  if (endsWithError === true) {
    return SpendOutcome.Errored;
  }
  if (endsWithError === false) {
    return SpendOutcome.Clean;
  }
  return SpendOutcome.Unknown;
}

export const SizeCoveragePopulation = {
  Merged: "deduped merged PRs",
  Captured: "captured PRs",
} as const;
export type SizeCoveragePopulation =
  (typeof SizeCoveragePopulation)[keyof typeof SizeCoveragePopulation];

const KPI_SUB_CLAUSE_SEPARATOR = " · ";

export function withSizeCoverage(
  sub: string,
  scanned: number,
  withoutLoc: number,
  population: SizeCoveragePopulation
): string {
  if (scanned <= 0) {
    return sub;
  }
  const sized = Math.max(0, scanned - withoutLoc);
  return `${sub}${KPI_SUB_CLAUSE_SEPARATOR}sized ${sized} of ${scanned} ${population} scanned`;
}

const RESIDUAL_SERIES_KEY = "other";
const RESIDUAL_SERIES_LABEL = "Other";

const RESIDUAL_SERIES_KEY_NAMESPACED = "__otherModels";
const RESIDUAL_SERIES_LABEL_NAMESPACED = "Other models";

export function residualSeries(emittedSeriesKeys: Iterable<string>): {
  key: string;
  label: string;
} {
  const taken = new Set(emittedSeriesKeys);
  if (!taken.has(RESIDUAL_SERIES_KEY)) {
    return { key: RESIDUAL_SERIES_KEY, label: RESIDUAL_SERIES_LABEL };
  }
  let key = RESIDUAL_SERIES_KEY_NAMESPACED;
  let suffix = 2;
  while (taken.has(key)) {
    key = `${RESIDUAL_SERIES_KEY_NAMESPACED}${suffix}`;
    suffix += 1;
  }
  return { key, label: RESIDUAL_SERIES_LABEL_NAMESPACED };
}

export type CategoryPopulation = {
  total: number;
  categories: number;
};

export function insightsPeriodDays(period: InsightsPeriod): number | null {
  return period === InsightsPeriod.All ? null : Number(period);
}
