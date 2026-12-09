import {
  deriveListEmptyReason,
  ListEmptyReason,
} from "@repo/api/src/list-empty-state";
import { CompleteSurfaceState } from "../../shared/lib/complete-surface-contract";
import type { BranchFilters } from "./branch-row";

export const BranchesListStateKind = {
  Loading: "loading",
  Empty: "empty",
  Rows: "rows",
} as const;
export type BranchesListStateKind =
  (typeof BranchesListStateKind)[keyof typeof BranchesListStateKind];

export type BranchesListStateSignals = {
  isPending: boolean;
  isError: boolean;
  hasActiveFilters: boolean;
  hasWindow: boolean;
  visibleRowCount: number;
  totalRows?: number;
  hasCompletePopulation?: boolean;
};

export type BranchesListEmptyState = {
  kind: typeof BranchesListStateKind.Empty;
  reason: ListEmptyReason;
  offerShowAllTime: boolean;
};

export type BranchesListState =
  | { kind: typeof BranchesListStateKind.Loading }
  | { kind: typeof BranchesListStateKind.Rows }
  | BranchesListEmptyState;

export function branchFiltersAreActive(filters: BranchFilters): boolean {
  return (
    filters.names.length > 0 ||
    filters.statuses.length > 0 ||
    filters.owners.length > 0 ||
    filters.repos.length > 0 ||
    filters.pullRequests.length > 0 ||
    filters.lastActiveRanges.length > 0 ||
    filters.tags.length > 0 ||
    filters.priorities.length > 0 ||
    filters.sessionPresence.length > 0 ||
    filters.locMin !== undefined ||
    filters.locMax !== undefined
  );
}

export function resolveBranchesListState(
  signals: BranchesListStateSignals
): BranchesListState {
  if (signals.isPending) {
    return { kind: BranchesListStateKind.Loading };
  }
  if (signals.visibleRowCount > 0) {
    return { kind: BranchesListStateKind.Rows };
  }
  const reason = deriveListEmptyReason({
    hasActiveFilters:
      signals.hasActiveFilters ||
      signals.hasWindow ||
      hasKnownPositiveTotal(signals.totalRows),
    isUnavailable: signals.isError,
  });
  return {
    kind: BranchesListStateKind.Empty,
    offerShowAllTime:
      reason === ListEmptyReason.Filtered &&
      signals.hasWindow &&
      !signals.hasActiveFilters,
    reason,
  };
}

export function selectBranchesListSurfaceState(
  signals: BranchesListStateSignals
): CompleteSurfaceState {
  if (signals.isPending) {
    return CompleteSurfaceState.Loading;
  }
  if (signals.isError) {
    return CompleteSurfaceState.Error;
  }
  if (signals.visibleRowCount > 0) {
    return signals.hasCompletePopulation === true
      ? CompleteSurfaceState.Ready
      : CompleteSurfaceState.Partial;
  }
  if (hasKnownPositiveTotal(signals.totalRows)) {
    return CompleteSurfaceState.Partial;
  }
  const state = resolveBranchesListState(signals);
  switch (state.kind) {
    case BranchesListStateKind.Loading:
      return CompleteSurfaceState.Loading;
    case BranchesListStateKind.Rows:
      return signals.hasCompletePopulation === true
        ? CompleteSurfaceState.Ready
        : CompleteSurfaceState.Partial;
    case BranchesListStateKind.Empty:
      return completeSurfaceStateForBranchesEmptyReason(state.reason);
    default: {
      const _exhaustive: never = state;
      return _exhaustive;
    }
  }
}

function hasKnownPositiveTotal(totalRows: number | undefined): boolean {
  return (
    totalRows !== undefined && Number.isSafeInteger(totalRows) && totalRows > 0
  );
}

function completeSurfaceStateForBranchesEmptyReason(
  reason: ListEmptyReason
): CompleteSurfaceState {
  switch (reason) {
    case ListEmptyReason.Unavailable:
      return CompleteSurfaceState.Unavailable;
    case ListEmptyReason.Filtered:
      return CompleteSurfaceState.FilteredEmpty;
    case ListEmptyReason.Empty:
      return CompleteSurfaceState.GenuineEmpty;
    default: {
      const _exhaustive: never = reason;
      return _exhaustive;
    }
  }
}
