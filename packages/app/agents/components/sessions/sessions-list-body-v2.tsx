"use client";

import { createContext, type ReactNode, useContext } from "react";
import { PagedListLoading } from "../../../shared/components/paged-list-loading";
import type { LoadingStallPhase } from "../../../shared/lib/loading-stall-phase";
import { ErroredEmpty, SessionsEmptyState } from "./sessions-empty-state";
import { renderSessionsListLoading } from "./sessions-list-loading-body";
import { SESSIONS_LIST_LOADING_LABEL } from "./sessions-list-loading-labels";
import type { SessionsListPagedSource } from "./sessions-list-surface-v2-props";

export function renderSessionsListBody({
  errorRecoveryAction,
  filtersActive,
  hasConnectedAgent,
  isAwaitingClampedPage,
  isError,
  isPending,
  isPlaceholderPage,
  isSyncing,
  listNarrowed,
  loadingLabel,
  onboardingAction,
  onClearFilters,
  onRetry,
  onShowAllTime,
  rowCount,
  showAllTimeOffered,
  stallPhase,
}: {
  errorRecoveryAction?: ReactNode;
  filtersActive: boolean;
  hasConnectedAgent: boolean;
  isAwaitingClampedPage: boolean;
  isError: boolean;
  isPending: boolean;
  isPlaceholderPage: boolean;
  isSyncing: boolean;
  listNarrowed: boolean;
  loadingLabel?: string;
  onboardingAction?: ReactNode;
  onClearFilters: () => void;
  onRetry?: () => void;
  onShowAllTime: () => void;
  rowCount: number;
  showAllTimeOffered: boolean;
  stallPhase: LoadingStallPhase;
}): ReactNode {
  const loading = renderSessionsListLoading({
    hasData: rowCount > 0,
    isLoading: isPending || isAwaitingClampedPage || isPlaceholderPage,
    loadingLabel,
    quietLoadingBody: <SessionsListSkeleton />,
    stallPhase,
  });
  if (loading) {
    return loading;
  }
  if (isPending || isAwaitingClampedPage) {
    return <SessionsListSkeleton />;
  }
  if (rowCount > 0) {
    return null;
  }
  return (
    <div className="p-4">
      <SessionsEmptyState
        errorRecoveryAction={errorRecoveryAction}
        hasConnectedAgent={hasConnectedAgent}
        isSyncing={isSyncing}
        onboardingAction={onboardingAction}
        onClearFilters={filtersActive ? onClearFilters : undefined}
        onRetry={onRetry}
        onShowAllTime={showAllTimeOffered ? onShowAllTime : undefined}
        signals={{ hasActiveFilters: listNarrowed, isUnavailable: isError }}
      />
    </div>
  );
}

export const SessionsListSkeletonTableContext = createContext<ReactNode>(null);

function SessionsListSkeleton() {
  const table = useContext(SessionsListSkeletonTableContext);
  return (
    <div data-testid="sessions-list-skeleton">
      {table ?? <PagedListLoading label={SESSIONS_LIST_LOADING_LABEL} />}
    </div>
  );
}

export function renderSessionsListContinuationError({
  besideRows,
  pagedSource,
}: {
  besideRows: boolean;
  pagedSource:
    | Pick<SessionsListPagedSource, "isContinuationError" | "refetch">
    | undefined;
}): ReactNode {
  if (!(besideRows && pagedSource?.isContinuationError)) {
    return null;
  }
  return (
    <ErroredEmpty
      onRetry={() => pagedSource.refetch({ cancelRefetch: false })}
    />
  );
}
