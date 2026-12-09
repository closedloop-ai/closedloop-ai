"use client";

import {
  setPrimaryTableSort,
  type TableSortRule,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { DEFAULT_DATE_RANGE } from "../../../shared/lib/format-utils";
import { CLEARED_SESSION_FACETS } from "./sessions-list-facets";
import { useSessionsSavedViewApplyHandler } from "./sessions-list-saved-views";
import {
  resolveSummaryCardToggle,
  toSessionsSortRules,
} from "./sessions-list-surface-controls";
import { toggleSetMember } from "./sessions-list-surface-model";
import { toSessionsListSortField } from "./sessions-list-surface-rows";
import type { SessionsListSurfaceV2Props } from "./sessions-list-surface-v2-props";
import {
  EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS,
  type SessionsListViewPatch,
  type SessionsListViewState,
  sessionsListSortPatch,
} from "./sessions-list-view-state";

export function useSessionsListViewActions({
  grouping,
  hiddenSummaryCards,
  onPageSizeChange,
  onToggleSummaryCard,
  savedViews,
  setUncontrolledPageSize,
  sorts,
  updateView,
  view,
}: {
  grouping: SessionsListViewState["grouping"];
  hiddenSummaryCards: SessionsListSurfaceV2Props["hiddenSummaryCards"];
  onPageSizeChange: SessionsListSurfaceV2Props["onPageSizeChange"];
  onToggleSummaryCard: SessionsListSurfaceV2Props["onToggleSummaryCard"];
  savedViews: SessionsListSurfaceV2Props["savedViews"];
  setUncontrolledPageSize: (pageSize: number) => void;
  sorts: readonly TableSortRule[];
  updateView: (patch: SessionsListViewPatch) => void;
  view: SessionsListViewState;
}) {
  const clearAllFilters = () => {
    updateView({
      customFieldFilters: EMPTY_SESSIONS_CUSTOM_FIELD_FILTERS,
      facets: CLEARED_SESSION_FACETS,
      dateRange: DEFAULT_DATE_RANGE,
      page: 0,
      scopeUserId: null,
      search: "",
    });
  };

  const clearSort = () => updateView({ ...sessionsListSortPatch([]), page: 0 });
  const applySort = (fieldId: string, direction?: "asc" | "desc") => {
    const typedFieldId = toSessionsListSortField(fieldId);
    if (!typedFieldId) {
      return;
    }
    const currentDirection = sorts.find(
      (sort) => sort.fieldId === typedFieldId
    )?.direction;
    const next = toSessionsSortRules(
      setPrimaryTableSort(
        sorts,
        typedFieldId,
        direction ?? currentDirection ?? "asc"
      )
    );
    updateView({ ...sessionsListSortPatch(next), page: 0 });
  };
  const applySorts = (nextSorts: readonly TableSortRule[]) =>
    updateView({
      ...sessionsListSortPatch(toSessionsSortRules(nextSorts)),
      page: 0,
    });
  const toggleColumn = (columnId: string) =>
    updateView((current) => ({
      visibleColumnIds: toggleSetMember(current.visibleColumnIds, columnId),
    }));
  const toggleSummaryCard = resolveSummaryCardToggle(
    updateView,
    hiddenSummaryCards,
    onToggleSummaryCard
  );
  const groupFromHeader = (columnId: string) =>
    updateView({
      grouping: {
        ...grouping,
        primary: { ...grouping.primary, fieldId: columnId },
      },
      page: 0,
    });
  const changePageSize = (nextPageSize: number) => {
    if (onPageSizeChange) {
      onPageSizeChange(nextPageSize);
    } else {
      setUncontrolledPageSize(nextPageSize);
    }
    updateView({ page: 0 });
  };
  const applySavedView = useSessionsSavedViewApplyHandler(
    savedViews,
    updateView
  );
  const saveCurrentView = (name: string) => savedViews?.onSave(name, view);

  return {
    applySavedView,
    applySort,
    applySorts,
    changePageSize,
    clearAllFilters,
    clearSort,
    groupFromHeader,
    saveCurrentView,
    toggleColumn,
    toggleSummaryCard,
  };
}
