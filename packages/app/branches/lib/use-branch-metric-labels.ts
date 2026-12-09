"use client";

import {
  BRANCH_METRIC_DICTIONARY,
  BranchMetricId,
} from "@repo/api/src/types/branch-metrics";
import {
  LOC_METRIC_DEFINITION,
  LocMetricDefinitionId,
} from "@repo/api/src/types/loc-metric-definitions";

const LOC_DEFINITION_BY_BRANCH_METRIC: Partial<
  Record<BranchMetricId, LocMetricDefinitionId>
> = {
  [BranchMetricId.CanonicalLocPerDollar]:
    LocMetricDefinitionId.BranchCanonicalPublicationLoc,
  [BranchMetricId.DetailLocPerDollar]:
    LocMetricDefinitionId.BranchDetailPublicationLoc,
  [BranchMetricId.ListLocPerDollar]:
    LocMetricDefinitionId.BranchListPublicationLoc,
  [BranchMetricId.PushedLocPerDollar]: LocMetricDefinitionId.BranchPushedLoc,
};

function shippedBranchMetricLabel(id: BranchMetricId): string {
  return BRANCH_METRIC_DICTIONARY[id].label;
}

function canonicalBranchMetricLabel(id: BranchMetricId): string {
  const definitionId = LOC_DEFINITION_BY_BRANCH_METRIC[id];
  if (definitionId === undefined) {
    return shippedBranchMetricLabel(id);
  }
  return LOC_METRIC_DEFINITION[definitionId].canonicalLabel;
}

export function useBranchMetricLabels(): (id: BranchMetricId) => string {
  return canonicalBranchMetricLabel;
}
