import {
  type InsightsTileAvailabilityMap,
  InsightsTileAvailabilityState,
} from "@repo/api/src/types/insights";

export function buildDeliveryTileAvailability({
  checkStatusAvailable,
  hasDecidedPrCohort,
  hasTtmEvidence,
}: {
  checkStatusAvailable: boolean;
  hasDecidedPrCohort: boolean;
  hasTtmEvidence: boolean;
}): InsightsTileAvailabilityMap {
  const unavailable = InsightsTileAvailabilityState.Unavailable;
  const available = InsightsTileAvailabilityState.Available;
  return {
    "kpi:merged": available,
    "kpi:kloc": available,
    "kpi:pr-size": available,
    "kpi:ttm": hasTtmEvidence ? available : unavailable,
    "kpi:merge-rate": hasDecidedPrCohort ? available : unavailable,
    "chart:branchesWithoutPr": available,
    "chart:branchesWithoutPr:donut": available,
    "chart:prByRepo": available,
    "chart:prByRepo:donut": available,
    "chart:checkStatus": checkStatusAvailable ? available : unavailable,
    "chart:checkStatus:bar": checkStatusAvailable ? available : unavailable,
  };
}

export function buildUtilizationTileAvailability({
  isOrg,
}: {
  isOrg: boolean;
}): InsightsTileAvailabilityMap {
  const state = isOrg
    ? InsightsTileAvailabilityState.Available
    : InsightsTileAvailabilityState.Unavailable;
  return {
    "kpi:backlog": state,
    "chart:reviewQueue": state,
    "chart:reviewQueue:donut": state,
    "chart:reviewerLoad": state,
  };
}
