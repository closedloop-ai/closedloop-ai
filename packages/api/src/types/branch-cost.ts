export type BranchCostFields = {
  estimatedCostUsd: number | null;
  attributedCostUsd?: number | null;
};

export type BranchSessionCostFields = {
  estimatedCostUsd: number | null;
  evenSplitCostUsd?: number | null;
  branchCount?: number;
};

export function resolveAttributedBranchCost(
  cost: BranchCostFields
): number | null {
  if (cost.attributedCostUsd !== undefined) {
    return cost.attributedCostUsd;
  }
  return cost.estimatedCostUsd;
}
