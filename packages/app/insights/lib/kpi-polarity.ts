import { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";

export const InsightsKpiKey = {
  Merged: "merged",
  Ttm: "ttm",
  Kloc: "kloc",
  Loc: "loc",
  Cost: "cost",
  MergeRate: "merge-rate",
  PrSize: "pr-size",
  Sessions: "sessions",
  Runtime: "runtime",
  Backlog: "backlog",
  Events: "events",
  Tokens: "tokens",
  InputTokens: "input-tokens",
  OutputTokens: "output-tokens",
  CacheTokens: "cache-tokens",
  Models: "models",
  ToolRuns: "tool-runs",
} as const;
export type InsightsKpiKey =
  (typeof InsightsKpiKey)[keyof typeof InsightsKpiKey];

export const KPI_METRIC_POLARITY: Record<InsightsKpiKey, MetricPolarity> = {
  [InsightsKpiKey.Merged]: MetricPolarity.HigherIsBetter,
  [InsightsKpiKey.Ttm]: MetricPolarity.LowerIsBetter,
  [InsightsKpiKey.Kloc]: MetricPolarity.HigherIsBetter,
  [InsightsKpiKey.Loc]: MetricPolarity.HigherIsBetter,
  [InsightsKpiKey.Cost]: MetricPolarity.LowerIsBetter,
  [InsightsKpiKey.MergeRate]: MetricPolarity.HigherIsBetter,
  [InsightsKpiKey.PrSize]: MetricPolarity.LowerIsBetter,
  [InsightsKpiKey.Sessions]: MetricPolarity.Neutral,
  [InsightsKpiKey.Runtime]: MetricPolarity.Neutral,
  [InsightsKpiKey.Backlog]: MetricPolarity.LowerIsBetter,
  [InsightsKpiKey.Events]: MetricPolarity.Neutral,
  [InsightsKpiKey.Tokens]: MetricPolarity.Neutral,
  [InsightsKpiKey.InputTokens]: MetricPolarity.Neutral,
  [InsightsKpiKey.OutputTokens]: MetricPolarity.Neutral,
  [InsightsKpiKey.CacheTokens]: MetricPolarity.HigherIsBetter,
  [InsightsKpiKey.Models]: MetricPolarity.Neutral,
  [InsightsKpiKey.ToolRuns]: MetricPolarity.Neutral,
};
