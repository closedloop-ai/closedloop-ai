"use client";

import type { ProjectStatus } from "@repo/api/src/types/project";
import { BULK_STATUS_ACTION_LABEL } from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import {
  mixedBulkActionCopy,
  useMixedBulkActionConfirmation,
} from "@repo/app/shared/bulk-actions/mixed-action-confirmation";
import {
  confirmMixedRowDrop,
  type MixedDropConfirm,
} from "@repo/app/shared/bulk-actions/mixed-drop";
import { ListSurface } from "@repo/app/shared/components/list-surface/list-surface";
import { selectionRowContextMenu } from "@repo/app/shared/components/selection-row-context-menu";
import { rowsMovedByDrag } from "@repo/app/shared/lib/priority-group-drop";
import { tableGroupCollapsePort } from "@repo/app/shared/lib/table-collapsed-groups";
import {
  GridTableListSurfaceBandChrome,
  GridTableListSurfaceBulkFlow,
  GridTableListSurfaceBulkPlacement,
  GridTableListSurfaceRootChrome,
  GridTableListSurfaceScrollChrome,
} from "@repo/design-system/components/ui/grid-table-list-surface";
import type { RowContextMenuRenderer } from "@repo/design-system/components/ui/row-context-menu";
import {
  ColumnMoveDirection,
  mergeColumnOrder,
  moveColumnByDirection,
} from "@repo/design-system/lib/column-order";
import { type ComponentProps, type ReactNode, useMemo, useState } from "react";
import {
  type ListBulkContextSelection,
  useListBulkSelection,
} from "../../shared/components/generic-artifact-surface/use-list-bulk-selection";
import type { ListToolbarSearchControl } from "../../shared/components/list-toolbar-search";
import { PagedListLoading } from "../../shared/components/paged-list-loading";
import { DateRange, DEFAULT_DATE_RANGE } from "../../shared/lib/format-utils";
import { useProjectArrangement } from "../hooks/use-project-arrangement";
import type { ProjectsDateRange } from "../hooks/use-projects-date-range";
import { PROJECT_LOADING_LABEL } from "../lib/project-artifact-list-copy";
import { projectBulkRow } from "../lib/project-bulk-row";
import type { ProjectGroupChange } from "../lib/project-group-change";
import { PROJECT_NOUN } from "../lib/project-noun";
import {
  buildProjectColumnFilterGroups,
  buildProjectFilterController,
  buildProjectFilterViewModel,
} from "../lib/project-summary-filter-model";
import type { ProjectSummaryRow } from "../lib/project-summary-row";
import {
  applyProjectGroupValue,
  buildProjectGroups,
  canDropProjectIntoGroup,
  canMoveProjectBetweenGroups,
  INITIAL_PROJECT_FILTERS,
  matchesProjectFilters,
  matchesProjectSearch,
  type ProjectSummaryGroup,
  projectGroupValue,
  sortProjects,
} from "../lib/project-summary-view";
import {
  type ProjectsRememberedViewHost,
  projectFilterUniverses,
} from "../lib/projects-remembered-view";
import { ProjectBoard } from "./project-board";
import type { ProjectIndexBulkSelection } from "./project-index-bulk-actions";
import { ProjectListSharedToolbar } from "./project-list-shared-toolbar";
import {
  type ProjectCellEditors,
  ProjectsEmptyState,
  type ProjectsEmptyStateCopy,
  ProjectsTable,
} from "./projects-table";

export type ProjectListProps = {
  readonly bulkSelection?: ProjectIndexBulkSelection;

  readonly dateRange?: ProjectsDateRange;

  readonly rows: readonly ProjectSummaryRow[];

  readonly isLoading?: boolean;

  readonly ownerRosterRows?: readonly ProjectSummaryRow[] | null;

  readonly emptyStateAction?: ReactNode;
  readonly emptyStateCopy?: ProjectsEmptyStateCopy;

  readonly rememberedView?: ProjectsRememberedViewHost;
  readonly getRowHref?: (row: ProjectSummaryRow) => string;

  readonly nowMs?: number;

  readonly onProjectGroupChange?: (
    nextRow: ProjectSummaryRow,
    previousRow: ProjectSummaryRow
  ) => void;

  readonly onProjectGroupChanges?: (
    changes: readonly ProjectGroupChange[]
  ) => void;
  /**
   * The host's own per-row project-management menu on the board's cards.
   * Absent disables it: a read-only host has no mutation to offer.
   */
  readonly rowActions?: (row: ProjectSummaryRow) => ReactNode;
  /** The same menu on the list's rows, opened by a right-click (ISS-14491). */
  readonly renderRowContextMenu?: RowContextMenuRenderer<ProjectSummaryRow>;
  /** Selection commands provided by the host that owns the Project mutations. */
  readonly renderSelectionRowMenu?: (
    context: ListBulkContextSelection<ProjectSummaryRow>
  ) => ReactNode;

  readonly cellEditors?: ProjectCellEditors;

  readonly statusGroups?: readonly ProjectStatus[];
};

export function ProjectList({
  bulkSelection,
  cellEditors,
  dateRange,
  emptyStateAction,
  emptyStateCopy,
  getRowHref,
  isLoading = false,
  nowMs,
  onProjectGroupChange,
  ownerRosterRows,
  onProjectGroupChanges,
  rememberedView,
  renderRowContextMenu,
  renderSelectionRowMenu,
  rowActions,
  rows,
  statusGroups,
}: ProjectListProps) {
  const { activeSearch, searchControl } = useProjectListSearch(dateRange);
  const { roster, universes } = useOwnerRoster(rows, ownerRosterRows);
  const arrangement = useProjectArrangement({
    dateRange,
    ownerRoster: roster,
    rememberedView,
    universes,
  });
  const {
    columnOrder,
    columnWidths,
    leadingColumnWidth,
    setColumnOrder,
    setColumnWidth,
    setVisibleColumnIds,
    visibleColumnIds,
  } = arrangement.columns;
  const {
    filters,
    groupBy,
    groupOrder,
    layout,
    secondaryGroupBy,
    secondaryGroupOrder,
    setFilters,
    showEmptyGroups,
    showEmptySubgroups,
    sortActive,
    sortBy,
    sortDir,
  } = arrangement;
  const [filterPopoverOpen, setFilterPopoverOpen] = useState(false);

  const [mountedNowMs] = useState(() => Date.now());

  const filterController = useMemo(
    () => buildProjectFilterController(filters, setFilters, rows),
    [filters, rows, setFilters]
  );
  const filterViewModel = useMemo(
    () => buildProjectFilterViewModel(rows),
    [rows]
  );
  const resolvedNowMs = nowMs ?? mountedNowMs;
  const filteredRows = useMemo(
    () =>
      rows.filter(
        (row) =>
          matchesProjectFilters(row, filters, resolvedNowMs) &&
          matchesProjectSearch(row, activeSearch)
      ),
    [activeSearch, filters, resolvedNowMs, rows]
  );

  const sortedRows = useMemo(
    () =>
      sortActive ? sortProjects(filteredRows, sortBy, sortDir) : filteredRows,
    [filteredRows, sortActive, sortBy, sortDir]
  );
  const groups = useMemo(
    () =>
      buildProjectGroups({
        groupBy,
        groupOrder,
        rows: sortedRows,
        secondaryGroupBy,
        secondaryGroupOrder,
        showEmptyGroups,
        showEmptySubgroups,
        statusGroups,
      }),
    [
      groupBy,
      groupOrder,
      secondaryGroupBy,
      secondaryGroupOrder,
      showEmptyGroups,
      showEmptySubgroups,
      sortedRows,
      statusGroups,
    ]
  );
  const filtersActive =
    filterController.activeChips.length > 0 || activeSearch.trim() !== "";
  const narrowed = isNarrowedList(filtersActive, dateRange);
  const wholePopulation = isWholePopulation(filtersActive, dateRange);
  const selectionController = useMemo(
    () =>
      bulkSelection
        ? {
            selectedIds: bulkSelection.selectedIds,
            onChange: bulkSelection.onChange,
          }
        : undefined,
    [bulkSelection]
  );
  const listBulkSelection = useListBulkSelection({
    actions: bulkSelection?.actions ?? [],
    controller: selectionController,
    enabled: bulkSelection?.enabled ?? false,
    noun: PROJECT_NOUN,
    rows: sortedRows,
  });
  const rowMenu = projectListRowMenu(
    renderRowContextMenu,
    renderSelectionRowMenu,
    listBulkSelection.contextSelection
  );
  const columnFilterGroups = useMemo(
    () => buildProjectColumnFilterGroups(filterController, filterViewModel),
    [filterController, filterViewModel]
  );

  const moveVisibleColumn = (
    columnId: string,
    direction: "start" | "left" | "right" | "end"
  ) =>
    setColumnOrder((current) => {
      if (direction === "left" || direction === "right") {
        return moveColumnByDirection(
          current,
          columnId,
          direction === "left"
            ? ColumnMoveDirection.Left
            : ColumnMoveDirection.Right
        );
      }
      const withoutColumn = current.filter((id) => id !== columnId);
      return direction === "start"
        ? [columnId, ...withoutColumn]
        : [...withoutColumn, columnId];
    });

  const mixedDrop = useMixedBulkActionConfirmation(PROJECT_MIXED_DROP_COPY);
  const rowsMovedBy = (row: ProjectSummaryRow) =>
    rowsMovedByDrag(
      row,
      listBulkSelection.gridSelection?.isRowSelected,
      groups,
      sortedRows
    );
  const applyGroupDrop = (
    row: ProjectSummaryRow,
    group: ProjectSummaryGroup,
    subgroup?: ProjectSummaryGroup
  ) => {
    if (
      !canDropProjectIntoGroup(
        groupBy,
        group.key,
        secondaryGroupBy,
        subgroup?.key
      )
    ) {
      return;
    }
    const moved = rowsMovedBy(row);
    const write = (writable: readonly ProjectSummaryRow[]) => {
      const changes = writable.map((candidate) => ({
        nextRow: applyProjectGroupValue(
          applyProjectGroupValue(candidate, groupBy, group.key, rows),
          secondaryGroupBy,
          subgroup?.key,
          rows
        ),
        previousRow: candidate,
      }));
      if (changes.length > 1 && onProjectGroupChanges) {
        onProjectGroupChanges(changes);
        return;
      }
      for (const change of changes) {
        onProjectGroupChange?.(change.nextRow, change.previousRow);
      }
    };
    const eligible = moved.filter((candidate) =>
      canMoveProjectBetweenGroups(candidate, groupBy, secondaryGroupBy)
    );
    if (eligible.length === moved.length) {
      write(moved);
      return;
    }

    confirmMixedProjectDrop({
      confirm: mixedDrop.requestConfirmation,
      eligible,
      groupBy,
      moved,
      subgroup,
      write,
    });
  };
  const listGroupDropEnabled = Boolean(groups && onProjectGroupChange);
  const { activeViewId, applyView, saveCurrentView, views } =
    arrangement.savedViews;

  let surface: ReactNode;
  const listLoad = projectListLoad(
    sortedRows.length,
    isLoading,
    layout,
    groups
  );
  if (listLoad.showEmpty) {
    surface = (
      <ProjectsEmptyOrLoading
        emptyStateAction={emptyStateAction}
        emptyStateCopy={emptyStateCopy}
        filtersActive={narrowed}
        isLoading={isLoading}
      />
    );
  } else if (layout === "board") {
    surface = (
      <ProjectBoard
        dragDisabled={!(groups && onProjectGroupChange)}
        getRowHref={getRowHref}
        groupBy={groupBy}
        groups={
          groups ?? [{ items: sortedRows, key: "all", label: "All projects" }]
        }
        onGroupDrop={applyGroupDrop}
        rowActions={rowActions}
        secondaryGroupBy={secondaryGroupBy}
        selection={listBulkSelection.gridSelection}
      />
    );
  } else {
    surface = (
      <ProjectsTable
        canDropOnGroup={
          listGroupDropEnabled
            ? (row, group, subgroup) =>
                canMoveProjectBetweenGroups(row, groupBy, secondaryGroupBy) &&
                canDropProjectIntoGroup(
                  groupBy,
                  group.key,
                  secondaryGroupBy,
                  subgroup?.key
                ) &&
                (projectGroupValue(row, groupBy) !== group.key ||
                  (subgroup !== undefined &&
                    projectGroupValue(row, secondaryGroupBy) !== subgroup.key))
            : undefined
        }
        cellEditors={cellEditors}
        columnOrder={columnOrder}
        columnWidths={columnWidths}
        emptyStateAction={emptyStateAction}
        emptyStateCopy={emptyStateCopy}
        filtersActive={narrowed}
        getRowHref={getRowHref}
        groupCollapse={tableGroupCollapsePort({
          collapsedGroups: arrangement.collapsedGroups,
          grouping: arrangement.grouping,
          groups,
          isCompletePopulation: wholePopulation,
          onCollapsedGroupsChange: arrangement.setCollapsedGroups,
        })}
        groups={listLoad.tableGroups}
        headerActions={{
          onFilter: (columnId) => {
            if (
              columnFilterGroups.some((candidate) => candidate.id === columnId)
            ) {
              setFilterPopoverOpen(true);
            }
          },
          onGroup: arrangement.setGroupBy,
          onMove: moveVisibleColumn,
        }}
        leadingColumnWidth={leadingColumnWidth}
        loadingRowsLabel={listLoad.loadingRowsLabel}
        onColumnOrderChange={(visibleOrder) =>
          setColumnOrder((current) => mergeColumnOrder(current, visibleOrder))
        }
        onColumnWidthChange={setColumnWidth}
        onGroupDrop={listGroupDropEnabled ? applyGroupDrop : undefined}
        onSort={arrangement.applySort}
        renderRowContextMenu={rowMenu}
        rowDrag={
          listGroupDropEnabled
            ? {
                canDragRow: (row) =>
                  canMoveProjectBetweenGroups(row, groupBy, secondaryGroupBy),
                getRowLabel: (row) => row.name,
                gripOnly: true,
                previewCount: (row) => rowsMovedBy(row).length,
              }
            : undefined
        }
        rows={sortedRows}
        selection={listBulkSelection.gridSelection}
        sortBy={sortActive ? sortBy : "none"}
        sortDir={sortDir}
        visibleColumnIds={visibleColumnIds}
      />
    );
  }

  const toolbar = (
    <ProjectListSharedToolbar
      dateRange={dateRange}
      filterController={filterController}
      filterMenu={{
        onOpenChange: setFilterPopoverOpen,
        open: filterPopoverOpen,
      }}
      filterViewModel={filterViewModel}
      groupBy={groupBy}
      groupOrder={groupOrder}
      layout={layout}
      onClearFilters={() => setFilters(INITIAL_PROJECT_FILTERS)}
      onClearSort={arrangement.clearSort}
      onGroupingChange={arrangement.setGrouping}
      onLayoutChange={arrangement.applyLayout}
      onSort={arrangement.applySort}
      savedViews={{
        activeViewId,
        onApply: applyView,
        onSave: saveCurrentView,
        views,
      }}
      search={searchControl}
      secondaryGroupBy={secondaryGroupBy}
      secondaryGroupOrder={secondaryGroupOrder}
      setVisibleColumnIds={setVisibleColumnIds}
      showEmptyGroups={showEmptyGroups}
      showEmptySubgroups={showEmptySubgroups}
      sortActive={sortActive}
      sortBy={sortBy}
      sortDir={sortDir}
      visibleColumnIds={visibleColumnIds}
    />
  );

  const scrollsInBand = sortedRows.length > 0 && layout !== "board";
  return (
    <>
      {mixedDrop.confirmationDialog}
      <ListSurface
        capabilities={{
          bulk: listBulkSelection.selectionBand,
          frame: {
            bulkFlow: GridTableListSurfaceBulkFlow.Floating,
            bulkPlacement: GridTableListSurfaceBulkPlacement.BeforeTable,
            rootChrome: GridTableListSurfaceRootChrome.Plain,
            scrollChrome: scrollsInBand
              ? GridTableListSurfaceScrollChrome.Plain
              : GridTableListSurfaceScrollChrome.Contents,
            toolbarChrome: GridTableListSurfaceBandChrome.Bare,
          },
          scroll: { testId: null },
          table: surface,
          toolbar,
        }}
      />
    </>
  );
}

const PROJECT_MIXED_DROP_COPY = mixedBulkActionCopy(PROJECT_NOUN);

function projectListRowMenu(
  renderSingle: ProjectListProps["renderRowContextMenu"],
  renderBulk: ProjectListProps["renderSelectionRowMenu"],
  context?: ListBulkContextSelection<ProjectSummaryRow>
): RowContextMenuRenderer<ProjectSummaryRow> | undefined {
  if (!(renderSingle && renderBulk && context)) {
    return renderSingle;
  }
  return (item, request) =>
    selectionRowContextMenu({
      clear: context.selection.clear,
      item,
      renderBulk: () => renderBulk(context),
      renderSingle,
      request,
      selectedRows: context.rows,
    });
}

function confirmMixedProjectDrop({
  confirm,
  eligible,
  groupBy,
  moved,
  subgroup,
  write,
}: {
  confirm: MixedDropConfirm;
  eligible: readonly ProjectSummaryRow[];
  groupBy: string;
  moved: readonly ProjectSummaryRow[];
  subgroup: ProjectSummaryGroup | undefined;
  write: (rows: readonly ProjectSummaryRow[]) => void;
}) {
  if (groupBy !== "status" || subgroup || eligible.length === 0) {
    return;
  }
  const byId = new Map(moved.map((row) => [row.id, row]));
  confirmMixedRowDrop({
    actionLabel: BULK_STATUS_ACTION_LABEL,
    eligible: eligible.map((row) => row.id),
    move: (ids) =>
      write(
        ids.flatMap((id) => {
          const row = byId.get(id);
          return row ? [row] : [];
        })
      ),
    selection: {
      confirm,
      toBulkRow: (id) => {
        const row = byId.get(id);
        return row ? projectBulkRow(row) : null;
      },
    },
    sourceIds: moved.map((row) => row.id),
  });
}

function isNarrowedList(
  filtersActive: boolean,
  dateRange: ProjectsDateRange | undefined
): boolean {
  return (
    filtersActive ||
    (dateRange !== undefined &&
      dateRange.range !== DEFAULT_DATE_RANGE &&
      dateRange.range !== DateRange.AllTime)
  );
}

function isWholePopulation(
  filtersActive: boolean,
  dateRange: ProjectsDateRange | undefined
): boolean {
  return (
    !filtersActive &&
    (dateRange === undefined || dateRange.range === DateRange.AllTime)
  );
}

function useProjectListSearch(dateRange: ProjectsDateRange | undefined): {
  activeSearch: string;
  searchControl: ListToolbarSearchControl | undefined;
} {
  const [searchText, setSearchText] = useState("");
  if (dateRange) {
    return { activeSearch: "", searchControl: undefined };
  }
  return {
    activeSearch: searchText,
    searchControl: { onChange: setSearchText, value: searchText },
  };
}

function useOwnerRoster(
  rows: readonly ProjectSummaryRow[],
  ownerRosterRows: readonly ProjectSummaryRow[] | null | undefined
) {
  const roster = ownerRosterRows === undefined ? rows : ownerRosterRows;
  const universes = useMemo(
    () => (roster ? projectFilterUniverses(roster) : undefined),
    [roster]
  );
  return { roster, universes };
}

function ProjectsEmptyOrLoading({
  isLoading,
  ...emptyState
}: ComponentProps<typeof ProjectsEmptyState> & { isLoading: boolean }) {
  return isLoading ? (
    <PagedListLoading label={PROJECT_LOADING_LABEL} />
  ) : (
    <ProjectsEmptyState {...emptyState} />
  );
}

function projectListLoad<TGroups>(
  rowCount: number,
  isLoading: boolean,
  layout: string,
  groups: TGroups | undefined
): {
  loadingRowsLabel: string | undefined;
  showEmpty: boolean;
  tableGroups: TGroups | undefined;
} {
  const loadingRows = rowCount === 0 && isLoading && layout !== "board";
  return {
    loadingRowsLabel: loadingRows ? PROJECT_LOADING_LABEL : undefined,
    showEmpty: rowCount === 0 && !loadingRows,
    tableGroups: loadingRows ? undefined : groups,
  };
}
