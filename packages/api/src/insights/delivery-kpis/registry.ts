import type { KpiFormat as KpiFormatType } from "../../types/insights.ts";
import { KpiFormat } from "../../types/insights.ts";
import {
  MERGED_LOC_LABEL,
  TOKENS_PER_LOC_LABEL,
} from "../../types/insights-loc-terminology-flag.ts";
import {
  LOC_METRIC_DEFINITION,
  LocMetricDefinitionId,
} from "../../types/loc-metric-definitions.ts";
import type { AggregationKey } from "./aggregations.ts";
import type {
  BranchMeasureKey,
  PrMeasureKey,
  SessionMeasureKey,
} from "./measures.ts";
import type {
  BranchPopulationKey,
  PrPopulationKey,
  SessionPopulationKey,
} from "./populations.ts";

export const DeliveryKpiKey = {
  MergeRate: "mergeRate",
  PrSize: "prSize",
  Loc: "loc",
  Cost: "cost",
  CostPerMergedPr: "costPerMergedPr",
  TokensPerLoc: "tokensPerLoc",
  TimeToMerge: "timeToMerge",
  ActivePrCount: "activePrCount",
  MergedLocPerDollar: "mergedLocPerDollar",
  MergedCount: "mergedCount",
  DecidedCount: "decidedCount",
  ReviewBacklog: "reviewBacklog",
  CapturedPrCount: "capturedPrCount",
  SessionsCount: "sessionsCount",
  SessionTokensTotal: "sessionTokensTotal",
} as const;
export type DeliveryKpiKey =
  (typeof DeliveryKpiKey)[keyof typeof DeliveryKpiKey];

type DerivedSpec = {
  numeratorKpi: DeliveryKpiKey;
  denominatorKpi: DeliveryKpiKey;
  scale?: number;
};

type BaseKpiDefinition = {
  key: DeliveryKpiKey;
  label: string;
  help: string;
  format: KpiFormatType;
  aggregate: AggregationKey;
  round?: number;
  internal?: boolean;
};

export type PrKpiDefinition = BaseKpiDefinition & {
  source: "pr";
  population: PrPopulationKey;
  measure: PrMeasureKey;
  onlyEnriched?: boolean;
};

export type BranchKpiDefinition = BaseKpiDefinition & {
  source: "branch";
  population: BranchPopulationKey;
  measure: BranchMeasureKey;
};

export type SessionKpiDefinition = BaseKpiDefinition & {
  source: "session";
  population: SessionPopulationKey;
  measure: SessionMeasureKey;
};

export type DerivedKpiDefinition = Omit<BaseKpiDefinition, "aggregate"> & {
  source: "derived";
  derived: DerivedSpec;
};

export type DeliveryKpiDefinition =
  | PrKpiDefinition
  | BranchKpiDefinition
  | SessionKpiDefinition
  | DerivedKpiDefinition;

export const DELIVERY_KPI_REGISTRY: readonly DeliveryKpiDefinition[] = [
  {
    key: DeliveryKpiKey.MergedCount,
    source: "pr",
    population: "mergedPrs",
    measure: "one",
    aggregate: "count",
    label: "Merged PRs",
    help: "PRs merged in range.",
    format: KpiFormat.Number,
  },
  {
    key: DeliveryKpiKey.DecidedCount,
    source: "pr",
    population: "decidedPrs",
    measure: "one",
    aggregate: "count",
    internal: true,
    label: "Decided PRs",
    help: "Merged + closed PRs in range.",
    format: KpiFormat.Number,
  },
  {
    key: DeliveryKpiKey.ActivePrCount,
    source: "pr",
    population: "activePrs",
    measure: "one",
    aggregate: "count",
    label: "Active PRs",
    help: "Open or draft PRs in range.",
    format: KpiFormat.Number,
  },
  {
    key: DeliveryKpiKey.ReviewBacklog,
    source: "pr",
    population: "reviewBacklogPrs",
    measure: "one",
    aggregate: "count",
    label: "Review backlog",
    help: "Open PRs awaiting review.",
    format: KpiFormat.Number,
  },
  {
    key: DeliveryKpiKey.CapturedPrCount,
    source: "pr",
    population: "capturedPrs",
    measure: "one",
    aggregate: "count",
    label: "Captured PRs",
    help: "PRs observed in range, any state.",
    format: KpiFormat.Number,
  },
  {
    key: DeliveryKpiKey.SessionsCount,
    source: "session",
    population: "sessions",
    measure: "one",
    aggregate: "count",
    label: "Sessions",
    help: "Agent sessions started in range.",
    format: KpiFormat.Number,
  },
  {
    key: DeliveryKpiKey.PrSize,
    source: "pr",
    population: "mergedPrs",
    measure: "linesGross",
    aggregate: "median",
    onlyEnriched: true,
    label: "Median PR size",
    help: "Median gross lines changed per merged PR (enriched PRs only).",
    format: KpiFormat.Number,
  },
  {
    key: DeliveryKpiKey.TimeToMerge,
    source: "pr",
    population: "mergedPrs",
    measure: "mergeLatencyMs",
    aggregate: "median",
    label: "Median time to merge",
    help: "Median PR-open → merge latency.",
    format: KpiFormat.Duration,
  },
  {
    key: DeliveryKpiKey.Loc,
    source: "pr",
    population: "mergedPrs",
    measure: "linesGross",
    aggregate: "sum",
    round: 0,
    label: MERGED_LOC_LABEL,
    help: "Gross lines landed in merged PRs.",
    format: KpiFormat.Number,
  },
  {
    key: DeliveryKpiKey.Cost,
    source: "session",
    population: "sessions",
    measure: "cost",
    aggregate: "sum",
    round: 2,
    label: "Cost",
    help: "Total agent spend (USD) in range.",
    format: KpiFormat.Currency,
  },
  {
    key: DeliveryKpiKey.SessionTokensTotal,
    source: "session",
    population: "sessions",
    measure: "tokens",
    aggregate: "sum",
    internal: true,
    label: "Tokens",
    help: "Total tokens across sessions in range.",
    format: KpiFormat.Tokens,
  },
  {
    key: DeliveryKpiKey.MergeRate,
    source: "derived",
    derived: {
      numeratorKpi: DeliveryKpiKey.MergedCount,
      denominatorKpi: DeliveryKpiKey.DecidedCount,
      scale: 100,
    },
    round: 0,
    label: "Merge rate",
    help: "Merged as a share of decided PRs (merged + closed).",
    format: KpiFormat.Percent,
  },
  {
    key: DeliveryKpiKey.CostPerMergedPr,
    source: "derived",
    derived: {
      numeratorKpi: DeliveryKpiKey.Cost,
      denominatorKpi: DeliveryKpiKey.MergedCount,
    },
    round: 2,
    label: "Cost per merged PR",
    help: "Total cost divided by merged PR count.",
    format: KpiFormat.Currency,
  },
  {
    key: DeliveryKpiKey.MergedLocPerDollar,
    source: "derived",
    derived: {
      numeratorKpi: DeliveryKpiKey.Loc,
      denominatorKpi: DeliveryKpiKey.Cost,
    },
    label: LOC_METRIC_DEFINITION[LocMetricDefinitionId.SessionMergedLoc].label,
    help: "Gross lines landed in merged PRs per dollar of agent spend. Higher is better.",
    format: KpiFormat.Number,
  },
  {
    key: DeliveryKpiKey.TokensPerLoc,
    source: "derived",
    derived: {
      numeratorKpi: DeliveryKpiKey.SessionTokensTotal,
      denominatorKpi: DeliveryKpiKey.Loc,
    },
    round: 0,
    label: TOKENS_PER_LOC_LABEL,
    help: "Total tokens divided by gross lines landed.",
    format: KpiFormat.Number,
  },
];
