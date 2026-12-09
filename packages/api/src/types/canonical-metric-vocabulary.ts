import {
  LOC_PER_DOLLAR_ALIAS_LABEL,
  MERGED_LOC_PER_DOLLAR_LABEL,
  PUSHED_LOC_PER_DOLLAR_LABEL,
} from "../utils/loc-per-dollar.ts";
import { TOTAL_ESTIMATED_COST_COPY } from "./total-estimated-cost-copy.ts";
import {
  TOTAL_TOKENS_ALIAS_LABEL,
  TOTAL_TOKENS_LABEL,
} from "./total-tokens-copy.ts";

export const CanonicalMetric = {
  TotalEstimatedCost: "total_estimated_cost",
  TotalTokens: "total_tokens",
  MergedLocPerDollar: "merged_loc_per_dollar",
  PushedLocPerDollar: "pushed_loc_per_dollar",
} as const;
export type CanonicalMetric =
  (typeof CanonicalMetric)[keyof typeof CanonicalMetric];

export const CANONICAL_METRIC_LABEL: Record<CanonicalMetric, string> = {
  [CanonicalMetric.TotalEstimatedCost]: TOTAL_ESTIMATED_COST_COPY.label,
  [CanonicalMetric.TotalTokens]: TOTAL_TOKENS_LABEL,
  [CanonicalMetric.MergedLocPerDollar]: MERGED_LOC_PER_DOLLAR_LABEL,
  [CanonicalMetric.PushedLocPerDollar]: PUSHED_LOC_PER_DOLLAR_LABEL,
};

export const CANONICAL_METRIC_ALIAS_LABEL: Record<CanonicalMetric, string> = {
  [CanonicalMetric.TotalEstimatedCost]: TOTAL_ESTIMATED_COST_COPY.shortLabel,
  [CanonicalMetric.TotalTokens]: TOTAL_TOKENS_ALIAS_LABEL,
  [CanonicalMetric.MergedLocPerDollar]: LOC_PER_DOLLAR_ALIAS_LABEL,
  [CanonicalMetric.PushedLocPerDollar]: LOC_PER_DOLLAR_ALIAS_LABEL,
};
