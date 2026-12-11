"use client";

import type { BranchListSortKey } from "@repo/api/src/types/branch-list-contract";
import type { GridTableListSurfaceMode } from "@repo/design-system/components/ui/grid-table-list-surface";
import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import { TableResetViewMenuItem } from "@repo/design-system/components/ui/table-options-menu-v2";
import type {
  TableGroupingState,
  TableSortRule,
  TableToggleOption,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { isListCustomFieldColumnId } from "../../custom-fields/lib/list-custom-field-columns";
import { ListSurfaceToolbar } from "../../shared/components/list-surface-toolbar";
import type { ListSurfaceSortGrouping } from "../../shared/components/list-surface-toolbar-parts";
import { TimezoneModeFilter } from "../../shared/components/timezone-mode-filter";
import type { ColumnViewModel } from "../../shared/lib/column-view-model";
import {
  admitFilterableGroups,
  groupableColumnOptions,
  sortableColumnOptions,
} from "../../shared/lib/column-view-model";
import { DEFAULT_TIMEZONE_MODE } from "../../shared/lib/date-window-timezone-mode";
import {
  buildFacetOnlyFiltersViewModel,
  NOOP_TABLE_FILTERS_CONTROLLER,
} from "../../shared/lib/facet-filter";
import { parseDateRange } from "../../shared/lib/format-utils";
import { TABLE_DATE_RANGE_OPTIONS } from "../../shared/lib/table-date-range-options";
import {
  APPROVED_BRANCH_TOGGLEABLE_COLUMNS,
  BRANCH_TOGGLEABLE_COLUMNS,
  type BranchColumnId,
} from "../hooks/use-branch-view-state";
import {
  BRANCH_COLUMN_VIEW_MODEL,
  branchSortKeyForColumn,
  branchSortRules,
  withoutBranchPriorityColumn,
  withoutBranchProjectColumn,
  withoutBranchTagsColumn,
} from "../lib/branch-column-view-model";
import { DEFAULT_BRANCH_FILTERS } from "../lib/branch-row";
import {
  branchesSummaryCardOptions,
  resolveBranchesSummaryCardVisibility,
} from "../lib/branches-summary-card-visibility";
import { useBranchMetricLabels } from "../lib/use-branch-metric-labels";
import type { BranchesCustomFieldColumns } from "./branch-custom-field-columns";
import {
  type BranchesPriorityColumnOptIn,
  type BranchesProjectColumnOptIn,
  type BranchesTagsColumnOptIn,
  type BranchesToolbarProps,
  useBranchToolbarFacetGroups,
} from "./branches-toolbar-model";

/**
 * ISS-9225 — the Branches list's Grid Table v2 toolbar.
 *
 * Branches shipped its v2 surface with no toolbar of its own: the surface took
 * an opaque `ReactNode` and every host injected the V1 toolbar, so there was no
 * canonical v2 toolbar for Sessions' to be consistent WITH. This is that
 * toolbar, and it is not a second implementation — it hands the same
 * `ListSurfaceToolbar` Sessions renders the arguments a branch list has.
 *
 * It takes {@link BranchesToolbarProps} verbatim, so every host and this toolbar
 * read ONE contract: a host builds the props once and hands them straight here.
 *
 * ISS-10301 retired the rollout gate that sentence used to name, along with the
 * deliberately-aligned v1 `SessionsToolbar` / `BranchesToolbar` pair whose
 * consistency this toolbar was written to restore. There is one Branches arm now
 * and `BranchesToolbarProps` lives in `./branches-toolbar-model`, the props half
 * of that retired pair.
 *
 * ISS-9676: sort and grouping are no longer absent. They arrive as
 * `sortGrouping`, derived from {@link BRANCH_COLUMN_VIEW_MODEL} rather than
 * hand-listed here — the historical blocker was that `ListSurfaceSortGrouping`
 * is one indivisible cluster and this list had no grouping vocabulary, so
 * reaching the Sort menu would also have rendered a Group menu over nothing.
 * The view model supplies both, and `columnControls` being absent still omits
 * grouping from the cluster. Sorting remains available because the responsive
 * card layout has no sortable column headers of its own. In the expanded grid,
 * the headers own Sort and this toolbar renders only Group and Options.
 */
export function BranchesListToolbarV2({
  approved = false,
  columnControls,
  columnViewModel: declaredColumnViewModel = BRANCH_COLUMN_VIEW_MODEL,
  customFieldColumns,
  dateRange,
  facets,
  filters,
  hiddenSummaryCards,
  includePriorityColumn = false,
  includeProjectColumn = false,
  includeTagsColumn = false,
  mode,
  now,
  onDateRangeChange,
  onFiltersChange,
  timezoneMode = DEFAULT_TIMEZONE_MODE,
  onTimezoneModeChange,
  onResetView,
  onToggleColumn,
  onToggleSummaryCard,
  rows,
  toggleableColumns,
  trailing,
  visibleColumns,
}: BranchesToolbarProps & {
  includePriorityColumn?: BranchesPriorityColumnOptIn["includePriorityColumn"];

  includeProjectColumn?: BranchesProjectColumnOptIn["includeProjectColumn"];

  includeTagsColumn?: BranchesTagsColumnOptIn["includeTagsColumn"];

  mode?: GridTableListSurfaceMode;

  columnControls?: BranchesColumnControls;

  columnViewModel?: readonly ColumnViewModel[];

  toggleableColumns?: readonly BranchesToggleableColumn[];

  customFieldColumns?: Pick<
    BranchesCustomFieldColumns,
    "onAddField" | "toggleColumn" | "toggleOptions" | "visibleColumnIds"
  >;
}) {
  const declaredColumns =
    toggleableColumns ??
    (approved ? APPROVED_BRANCH_TOGGLEABLE_COLUMNS : BRANCH_TOGGLEABLE_COLUMNS);
  const columnsWithPriorityOptIn = includePriorityColumn
    ? declaredColumns
    : withoutBranchPriorityColumn(declaredColumns);
  const columnsWithTagsOptIn = includeTagsColumn
    ? columnsWithPriorityOptIn
    : withoutBranchTagsColumn(columnsWithPriorityOptIn);
  const columnDefinitions = includeProjectColumn
    ? columnsWithTagsOptIn
    : withoutBranchProjectColumn(columnsWithTagsOptIn);
  const viewModelWithPriorityOptIn = includePriorityColumn
    ? declaredColumnViewModel
    : withoutBranchPriorityColumn(declaredColumnViewModel);
  const viewModelWithTagsOptIn = includeTagsColumn
    ? viewModelWithPriorityOptIn
    : withoutBranchTagsColumn(viewModelWithPriorityOptIn);
  const columnViewModel = includeProjectColumn
    ? viewModelWithTagsOptIn
    : withoutBranchProjectColumn(viewModelWithTagsOptIn);
  const columns: readonly TableToggleOption[] = [
    ...columnDefinitions.map((column) => ({
      key: column.id,
      label: column.label,
    })),
    ...(customFieldColumns?.toggleOptions ?? []),
  ];
  const branchMetricLabel = useBranchMetricLabels();
  const summaryCardsConfigurable =
    onToggleSummaryCard !== undefined && hiddenSummaryCards !== undefined;
  const facetGroups = useBranchToolbarFacetGroups({
    approved,
    facets,
    filters,
    includePriorityColumn,
    includeTagsColumn,
    now,
    onFiltersChange,
    rows,
  });
  return (
    <ListSurfaceToolbar
      columns={columns}
      dateRange={dateRange}
      dateRangeOptions={TABLE_DATE_RANGE_OPTIONS}
      filterController={NOOP_TABLE_FILTERS_CONTROLLER}
      filterViewModel={buildFacetOnlyFiltersViewModel(
        columnControls?.grouping && approved
          ? admitFilterableGroups(columnViewModel, facetGroups)
          : facetGroups
      )}
      leadingTrailing={
        onTimezoneModeChange === undefined ? null : (
          <TimezoneModeFilter
            onChange={onTimezoneModeChange}
            value={timezoneMode}
          />
        )
      }
      metrics={
        summaryCardsConfigurable
          ? branchesSummaryCardOptions(branchMetricLabel)
          : undefined
      }
      mode={mode}
      onAddField={customFieldColumns?.onAddField}
      onClearFilters={() => onFiltersChange(DEFAULT_BRANCH_FILTERS)}
      onDateRangeChange={(next) => onDateRangeChange(parseDateRange(next))}
      onToggleColumn={(columnId) => {
        if (isListCustomFieldColumnId(columnId)) {
          customFieldColumns?.toggleColumn(columnId);
          return;
        }
        toggleBranchColumn(columnId, onToggleColumn);
      }}
      onToggleMetric={
        summaryCardsConfigurable ? onToggleSummaryCard : undefined
      }
      optionsTrailing={
        onResetView ? <TableResetViewMenuItem onSelect={onResetView} /> : null
      }
      sortGrouping={
        columnControls
          ? resolveBranchSortGrouping(columnControls, columnViewModel)
          : undefined
      }
      trailing={trailing}
      visibleColumnIds={customFieldColumns?.visibleColumnIds ?? visibleColumns}
      visibleMetricKeys={
        summaryCardsConfigurable
          ? resolveBranchesSummaryCardVisibility(hiddenSummaryCards)
              .visibleCardKeys
          : undefined
      }
    />
  );
}

function toggleBranchColumn(
  columnId: string,
  onToggleColumn: (id: BranchColumnId) => void
): void {
  const column = [
    ...APPROVED_BRANCH_TOGGLEABLE_COLUMNS,
    ...BRANCH_TOGGLEABLE_COLUMNS,
  ].find((candidate) => candidate.id === columnId);
  if (column) {
    onToggleColumn(column.id);
  }
}

export type BranchesColumnControls = {
  grouping?: TableGroupingState;
  onGroupingChange?: (grouping: TableGroupingState) => void;

  onResetSort: () => void;
  onSortChange: (sortKey: BranchListSortKey, direction: SortDirection) => void;
  sortDir: SortDirection;

  sortKey: string;
};

function resolveBranchSortGrouping(
  columnControls: BranchesColumnControls,
  columnViewModel: readonly ColumnViewModel[]
): ListSurfaceSortGrouping {
  const applySortField = (fieldId: string, direction: SortDirection) => {
    const sortKey = branchSortKeyForColumn(fieldId);
    if (sortKey) {
      columnControls.onSortChange(sortKey, direction);
    }
  };
  const sorts = branchSortRules(columnControls.sortKey, columnControls.sortDir);
  const grouping =
    columnControls.grouping && columnControls.onGroupingChange
      ? {
          allowEmptyGroups: false,
          grouping: columnControls.grouping,
          groupOptions: groupableColumnOptions(columnViewModel),
          onGroupingChange: columnControls.onGroupingChange,
        }
      : {};
  return {
    ...grouping,
    maxSortRules: 1,
    onClearSort: columnControls.onResetSort,
    onSort: (fieldId: string, direction: SortDirection = "asc") =>
      applySortField(fieldId, direction),
    onSortsChange: (sorts: readonly TableSortRule[]) => {
      const [primary] = sorts;
      if (primary) {
        applySortField(primary.fieldId, primary.direction);
        return;
      }
      columnControls.onResetSort();
    },
    sortBy: sorts[0]?.fieldId ?? null,
    sortOptions: sortableColumnOptions(columnViewModel),
    sorts,
  };
}

export type BranchesToggleableColumn = { id: BranchColumnId; label: string };
