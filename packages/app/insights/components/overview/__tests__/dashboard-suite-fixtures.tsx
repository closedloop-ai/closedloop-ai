import { DASHBOARD_ROW_LABELS, DashboardRowTour } from "../dashboard-tiles";

export const succeeded = (data: unknown) => ({
  isPlaceholderData: false,
  isSuccess: true,
  isError: false,
  isLoading: false,
  isFetching: false,
  data,
});
export const refetching = (data: unknown) => ({
  isSuccess: true,
  isError: false,
  isLoading: false,
  isFetching: true,
  isPlaceholderData: true,
  data,
});
export const pending = () => ({
  isSuccess: false,
  isError: false,
  isLoading: true,
  isFetching: true,
  isPlaceholderData: false,
  data: undefined,
});
export const errored = () => ({
  isPlaceholderData: false,
  isSuccess: false,
  isError: true,
  isLoading: false,
  isFetching: false,
  data: undefined,
});

export const DEGRADED_RE = /dashboard metrics are temporarily unavailable/i;
export const ROW_DEGRADED_RE = new RegExp(
  `${DASHBOARD_ROW_LABELS[DashboardRowTour.Models]} is temporarily unavailable`,
  "i"
);
export const RETRY_RE = /retry/i;
export const RETRYING_RE = /retrying/i;
export const RETRY_IDLE_RE = /^retry .+/i;
export const RETRY_BUSY_RE = /^retrying .+/i;
export const retryNameFor = (label: string) => `Retry ${label}`;
export const AUTONOMY_DEGRADED_RE = new RegExp(
  `${DASHBOARD_ROW_LABELS[DashboardRowTour.Autonomy]} is temporarily unavailable`,
  "i"
);
export const SESSIONS_ERROR_RE = /recent sessions are temporarily unavailable/i;
export const NO_SESSIONS_RE = /no agent sessions yet/i;
export const AI_IMPACT_RE = /ai impact/i;

export const emptySeries = { series: [], points: [] };
export const webUtilization = {
  kpis: [],
  charts: { eventActivity: emptySeries },
};
export const webAgents = {
  kpis: [],
  charts: { modelUsageOverTime: emptySeries, modelBreakdown: [] },
};
export const webDelivery = { kpis: [], charts: {} };
export function sessions(total: number) {
  return succeeded({
    total,
    items: Array.from({ length: Math.min(total, 1) }, (_, i) => ({
      id: `s${i}`,
    })),
  });
}

export function refetchingSessions(total: number) {
  return {
    ...sessions(total),
    isFetching: true,
  };
}
