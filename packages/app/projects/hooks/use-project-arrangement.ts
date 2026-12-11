"use client";

import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import type { SavedViewCollection } from "@repo/design-system/lib/table-saved-views";
import { useCallback, useMemo } from "react";
import { buildGrouping } from "../../shared/components/table-toolbar-controls";
import type { RememberedUniverses } from "../../shared/remembered-view/remembered-view-policy";
import { useRememberedSetter } from "../../shared/remembered-view/use-remembered-setter";
import { pruneProjectFilters } from "../lib/project-filter-state";
import type { ProjectViewState } from "../lib/project-saved-views";
import type { ProjectSummaryRow } from "../lib/project-summary-row";
import {
  isProjectSummarySortColumn,
  type ProjectLayout,
  type ProjectSummaryFilters,
} from "../lib/project-summary-view";
import {
  distinctProjectGrouping,
  type ProjectsRememberedFields,
  type ProjectsRememberedViewHost,
  projectGroupingLevels,
  useProjectsRememberedView,
} from "../lib/projects-remembered-view";
import {
  projectColumnsForViewState,
  useProjectColumnPreferences,
  useProjectSavedViews,
} from "./use-project-view-state";
import type { ProjectsDateRange } from "./use-projects-date-range";

export function useProjectArrangement({
  dateRange,
  ownerRoster,
  rememberedView,
  universes,
}: {
  dateRange?: ProjectsDateRange;
  ownerRoster: readonly ProjectSummaryRow[] | null;
  rememberedView?: ProjectsRememberedViewHost;
  universes?: RememberedUniverses<ProjectsRememberedFields>;
}) {
  const view = useProjectsRememberedView(rememberedView, universes);
  const { apply, setFilters: rememberFilters, value } = view;
  const filters = useMemo(
    () =>
      ownerRoster
        ? pruneProjectFilters(value.filters, ownerRoster)
        : value.filters,
    [ownerRoster, value.filters]
  );
  const grouping = distinctProjectGrouping(value.grouping);
  const levels = useMemo(() => projectGroupingLevels(grouping), [grouping]);
  const setFilters = useRememberedSetter<ProjectSummaryFilters>(
    filters,
    rememberFilters
  );
  const { setGrouping: rememberGrouping } = view;
  const setGrouping = useRememberedSetter(
    grouping,
    useCallback(
      (next: typeof grouping) => {
        rememberGrouping(distinctProjectGrouping(next));
      },
      [rememberGrouping]
    )
  );
  const columns = useProjectColumnPreferences(value.columns, view.setColumns);
  const setRange = dateRange?.setRange;
  const capturedRange = dateRange?.range;

  const { columnOrder, columnWidths, leadingColumnWidth, visibleColumnIds } =
    columns;
  const currentColumns = value.columns;
  const applySavedViewSelection = useCallback(
    (
      savedViews: SavedViewCollection<ProjectViewState>,
      state: ProjectViewState | null
    ) => {
      if (state?.dateRange !== undefined) {
        setRange?.(state.dateRange);
      }
      apply(
        state
          ? {
              columns: projectColumnsForViewState(currentColumns, state),
              filters: state.filters,
              grouping: distinctProjectGrouping(buildGrouping(state)),
              layout: state.layout,
              savedViews,
              sortActive: state.sortActive,
              sortBy: isProjectSummarySortColumn(state.sortBy)
                ? state.sortBy
                : "name",
              sortDir: state.sortDir,
            }
          : { savedViews }
      );
    },
    [apply, currentColumns, setRange]
  );
  const { layout, sortActive, sortBy, sortDir } = value;
  const captureViewState = useCallback(
    (): ProjectViewState => ({
      ...levels,
      columnOrder: [...columnOrder],
      columnWidths: { ...columnWidths },
      ...(capturedRange === undefined ? {} : { dateRange: capturedRange }),
      filters: {
        ...filters,
        assigneeIds: [...filters.assigneeIds],
        priorities: [...filters.priorities],
        statuses: [...filters.statuses],
        tagIds: [...filters.tagIds],
      },
      layout,
      leadingColumnWidth,
      sortActive,
      sortBy,
      sortDir,
      visibleColumnIds: [...visibleColumnIds],
    }),
    [
      capturedRange,
      columnOrder,
      columnWidths,
      filters,
      layout,
      leadingColumnWidth,
      levels,
      sortActive,
      sortBy,
      sortDir,
      visibleColumnIds,
    ]
  );
  const savedViews = useProjectSavedViews({
    applySelection: applySavedViewSelection,
    captureViewState,
    collection: value.savedViews,
    remember: view.setSavedViews,
  });

  return {
    ...levels,
    applyLayout: (nextLayout: ProjectLayout) =>
      apply({
        layout: nextLayout,
        ...(nextLayout === "board" && levels.groupBy === "none"
          ? { grouping: buildGrouping({ ...levels, groupBy: "owner" }) }
          : {}),
      }),
    applySort: (column: string, direction: SortDirection = "asc") => {
      if (isProjectSummarySortColumn(column)) {
        apply({ sortActive: true, sortBy: column, sortDir: direction });
      }
    },
    clearSort: () =>
      apply({ sortActive: false, sortBy: "name", sortDir: "asc" }),
    collapsedGroups: value.collapsedGroups,
    columns,
    filters,
    grouping,
    isReady: view.isReady,
    layout,
    rememberedView: view,
    savedViews,
    setCollapsedGroups: view.setCollapsedGroups,
    setFilters,
    setGroupBy: (groupBy: string) =>
      setGrouping((current) =>
        buildGrouping({ ...projectGroupingLevels(current), groupBy })
      ),
    setGrouping,
    sortActive,
    sortBy,
    sortDir,
  };
}
