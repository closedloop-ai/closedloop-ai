"use client";
import { GridInteractionState } from "@repo/design-system/lib/grid-interaction-contract";
import { CompleteSurfaceState } from "../../../shared/lib/complete-surface-contract";
import { SessionsListReadState } from "../../lib/sessions-list-read-state";
import type { SessionsListPagedSource } from "./sessions-list-surface-v2-props";

export function withoutGroupedColumn(
  visibleColumnIds: ReadonlySet<string>,
  groupedColumnId: string | null
): ReadonlySet<string> {
  if (!(groupedColumnId && visibleColumnIds.has(groupedColumnId))) {
    return visibleColumnIds;
  }
  const next = new Set(visibleColumnIds);
  next.delete(groupedColumnId);
  return next;
}

export function isSessionsListReadError(
  surfaceState: CompleteSurfaceState,
  visibleRowCount: number
): boolean {
  // A zero-row partial read cannot license either canonical empty narrative.
  return (
    surfaceState === CompleteSurfaceState.Error ||
    surfaceState === CompleteSurfaceState.Unavailable ||
    (surfaceState === CompleteSurfaceState.Partial && visibleRowCount === 0)
  );
}

export function resolveSessionsGridInteractionState({
  isError,
  isPlaceholderPage,
}: {
  isError: boolean;
  isPlaceholderPage: boolean;
}): GridInteractionState | undefined {
  if (isPlaceholderPage) {
    return GridInteractionState.Loading;
  }
  return isError ? GridInteractionState.Error : undefined;
}

export function SessionsLiveUpdateStatus({
  announcement,
  besideRows,
}: Readonly<{ announcement: string | null; besideRows: boolean }>) {
  if (!besideRows) {
    return null;
  }
  return (
    <output
      aria-atomic="true"
      className="sr-only"
      data-testid="sessions-live-update-status"
    >
      {announcement}
    </output>
  );
}

export function isSessionsListReadFailure(
  readState: SessionsListReadState
): boolean {
  return (
    readState === SessionsListReadState.Error ||
    readState === SessionsListReadState.Unavailable
  );
}

export function isRowSetLoading(
  pagedSource:
    | Pick<SessionsListPagedSource, "isFirstPageLoading" | "isLoading">
    | undefined
): boolean {
  return (
    pagedSource?.isLoading === true || pagedSource?.isFirstPageLoading === true
  );
}
