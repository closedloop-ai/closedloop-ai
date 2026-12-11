import type { UtilizationInsightsResponse } from "@closedloop-ai/loops-api/insights";

export function overlayLocalActivityHeatmap(
  cloud: UtilizationInsightsResponse,
  local: UtilizationInsightsResponse | undefined
): UtilizationInsightsResponse {
  if (!needsLocalActivityHeatmap(cloud)) {
    return cloud;
  }
  const localHeatmap = local?.charts.activityHeatmap;
  if (!hasCells(localHeatmap)) {
    return cloud;
  }
  return {
    ...cloud,
    charts: {
      ...cloud.charts,
      activityHeatmap: localHeatmap,
    },
  };
}

function hasCells(
  heatmap: UtilizationInsightsResponse["charts"]["activityHeatmap"]
): boolean {
  return (heatmap?.cells.length ?? 0) > 0;
}

export function needsLocalActivityHeatmap(
  cloud: UtilizationInsightsResponse
): boolean {
  return !hasCells(cloud.charts.activityHeatmap);
}
