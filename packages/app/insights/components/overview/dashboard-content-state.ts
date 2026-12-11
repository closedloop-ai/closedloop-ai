export const DashboardContentState = {
  Loading: "loading",
  Degraded: "degraded",
  Empty: "empty",
  Quiet: "quiet",
  Ready: "ready",
} as const;
export type DashboardContentState =
  (typeof DashboardContentState)[keyof typeof DashboardContentState];

export function resolveDashboardContentState({
  analyticsAllFailed,
  analyticsAllSettled,
  empty,
  emptyBodyShown,
  orgHasNeverSynced,
  orgSessionHistoryPending,
  recentSessionsPending,
}: {
  analyticsAllFailed: boolean;
  analyticsAllSettled: boolean;
  empty: boolean;
  orgHasNeverSynced: boolean;
  emptyBodyShown: boolean;
  orgSessionHistoryPending: boolean;
  recentSessionsPending: boolean;
}): DashboardContentState {
  if (analyticsAllFailed) {
    return DashboardContentState.Degraded;
  }
  if (empty) {
    if (orgSessionHistoryPending) {
      return DashboardContentState.Loading;
    }
    if (orgHasNeverSynced) {
      return DashboardContentState.Empty;
    }
    if (emptyBodyShown) {
      return DashboardContentState.Quiet;
    }
  }
  if (analyticsAllSettled && !recentSessionsPending) {
    return DashboardContentState.Ready;
  }
  return DashboardContentState.Loading;
}
