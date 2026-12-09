import type { InsightsTileAvailabilityMap } from "@closedloop-ai/loops-api/insights";
import { InsightsTileAvailabilityState } from "@closedloop-ai/loops-api/insights";

export function buildDeliveryTileAvailability({
  hasDecidedPrCohort,
  hasTtmEvidence,
}: {
  hasDecidedPrCohort: boolean;
  hasTtmEvidence: boolean;
}): InsightsTileAvailabilityMap {
  const available = InsightsTileAvailabilityState.Available;
  const unavailable = InsightsTileAvailabilityState.Unavailable;
  return {
    "kpi:merged": available,
    "kpi:ttm": hasTtmEvidence ? available : unavailable,
    "kpi:merge-rate": hasDecidedPrCohort ? available : unavailable,
    "chart:prByRepo": unavailable,
    "chart:prByRepo:donut": unavailable,
    "chart:prByState": unavailable,
    "chart:prByState:donut": unavailable,
    "chart:branchesWithoutPr": unavailable,
    "chart:branchesWithoutPr:donut": unavailable,
    "chart:checkStatus": unavailable,
    "chart:checkStatus:bar": unavailable,
  };
}

export function buildUtilizationTileAvailability(): InsightsTileAvailabilityMap {
  const unavailable = InsightsTileAvailabilityState.Unavailable;
  return {
    "kpi:backlog": unavailable,
    "chart:reviewQueue": unavailable,
    "chart:reviewQueue:donut": unavailable,
    "chart:reviewerLoad": unavailable,
  };
}
