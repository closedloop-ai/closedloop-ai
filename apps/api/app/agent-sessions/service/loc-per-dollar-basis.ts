import { MergedLocPerDollarBasis } from "@repo/api/src/types/merged-loc-per-dollar-basis";
import type { SessionCostSplit } from "./usage-cost-split";

export const LocPerDollarBasis = {
  Total: "total",
} as const;
export type LocPerDollarBasis =
  (typeof LocPerDollarBasis)[keyof typeof LocPerDollarBasis];

export type LocPerDollarCostBasis = {
  basis: LocPerDollarBasis;
  costUsd: number;
  excludedUsd: number;
};

export function resolveLocPerDollarCostBasis(
  costSplit: SessionCostSplit
): LocPerDollarCostBasis {
  return {
    basis: LocPerDollarBasis.Total,
    costUsd: costSplit.totalEstimatedCost,
    excludedUsd: 0,
  };
}

export function toMergedLocPerDollarBasis(
  basis: LocPerDollarBasis
): MergedLocPerDollarBasis {
  return WIRE_BASIS_BY_COST_BASIS[basis];
}

const WIRE_BASIS_BY_COST_BASIS: Record<
  LocPerDollarBasis,
  MergedLocPerDollarBasis
> = {
  [LocPerDollarBasis.Total]: MergedLocPerDollarBasis.MergedLinesOverTotalCost,
};
