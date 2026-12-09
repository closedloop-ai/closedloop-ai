export function resolveBranchesSummaryPending({
  analyticsPending,
  listPending,
  hasData,
}: {
  analyticsPending: boolean;
  listPending: boolean;
  hasData: boolean;
}) {
  return (listPending && !hasData) || analyticsPending;
}

export function resolveBranchesSummaryErrored({
  analyticsError,
  listError,
  pageDataAnalyticsError,
}: {
  analyticsError: boolean;
  listError: boolean;
  pageDataAnalyticsError: boolean;
}) {
  return analyticsError || pageDataAnalyticsError || listError;
}
