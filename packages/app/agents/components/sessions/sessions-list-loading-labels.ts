export const SESSIONS_LIST_LOADING_LABEL = "Loading sessions...";

export const SESSIONS_LIST_SEARCHING_LABEL = "Searching sessions...";

export function isSessionsReadInitiallyLoading({
  isViewReady,
  isListLoading,
}: {
  isViewReady: boolean;
  isListLoading: boolean;
}): boolean {
  return !isViewReady || isListLoading;
}

export function getSessionsTableLoadingLabel({
  hasData,
  isInitialLoading,
  isRefreshingWithPreviousData,
  isSourceStarting,
  search,
}: {
  hasData: boolean;
  isInitialLoading: boolean;
  isRefreshingWithPreviousData: boolean;
  isSourceStarting: boolean;
  search: string | undefined;
}): string | undefined {
  if (isRefreshingWithPreviousData) {
    return getSessionsLoadingLabel(search);
  }

  if ((isSourceStarting || isInitialLoading) && !hasData) {
    return getSessionsLoadingLabel(search);
  }

  return undefined;
}

function getSessionsLoadingLabel(search: string | undefined): string {
  return search ? SESSIONS_LIST_SEARCHING_LABEL : SESSIONS_LIST_LOADING_LABEL;
}
