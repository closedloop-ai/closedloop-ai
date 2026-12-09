import type { BranchPageDetail } from "@repo/api/src/types/branch";
import {
  attachSessionEvenSplitCosts,
  type BranchSessionCostUsage,
  evenSplitBranchCost,
  rawBranchCost,
} from "../branch-cost-attribution";

export function attachCanonicalCloudDetailCost(
  detail: BranchPageDetail,
  usage: BranchSessionCostUsage,
  branchCounts: Map<string, number>
): void {
  const replicatedUsd = rawBranchCost(usage);
  const attributedUsd = evenSplitBranchCost(usage, branchCounts);

  detail.estimatedCostUsd = replicatedUsd;
  detail.attributedCostUsd = attributedUsd;
  for (const session of detail.sessions) {
    const branchCount = branchCounts.get(session.sessionId);
    if (branchCount === undefined) {
      Reflect.deleteProperty(session, "branchCount");
    } else {
      session.branchCount = branchCount;
    }
  }
  attachSessionEvenSplitCosts(detail, branchCounts);

  const cost = detail.canonicalProjection?.list.cost;
  if (cost) {
    cost.replicatedUsd = replicatedUsd;
    cost.attributedUsd = attributedUsd;
  }
}

export function synchronizeCanonicalCloudDetailCost(
  detail: BranchPageDetail
): void {
  const cost = detail.canonicalProjection?.list.cost;
  if (!cost) {
    return;
  }
  cost.replicatedUsd = detail.estimatedCostUsd;
  cost.attributedUsd = detail.attributedCostUsd;
}
