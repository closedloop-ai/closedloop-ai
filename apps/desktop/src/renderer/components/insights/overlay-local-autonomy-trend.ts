import type {
  AgentsInsightsResponse,
  TimeSeries,
} from "@closedloop-ai/loops-api/insights";

export function overlayLocalAutonomyTrend(
  cloud: AgentsInsightsResponse,
  local: AgentsInsightsResponse | undefined
): AgentsInsightsResponse {
  if (hasMeasuredValues(cloud.charts.autonomyTrend)) {
    return cloud;
  }
  const localTrend = local?.charts.autonomyTrend;
  if (!hasMeasuredValues(localTrend)) {
    return cloud;
  }
  return {
    ...cloud,
    charts: {
      ...cloud.charts,
      autonomyTrend: localTrend,
    },
  };
}

function hasMeasuredValues(series: TimeSeries | undefined): boolean {
  return Boolean(
    series?.points.some((point) =>
      Object.values(point.values).some((value) => value !== null)
    )
  );
}
