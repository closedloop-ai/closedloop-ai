"use client";

import {
  ActiveFiltersBar,
  hasVisibleActiveFilters,
} from "@repo/design-system/components/ui/active-filters-bar";
import type { FilterPopover } from "@repo/design-system/components/ui/filter-popover";
import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import type {
  TableFiltersController,
  TableFiltersViewModel,
} from "@repo/design-system/components/ui/table-filters";
import type {
  TableFieldOption,
  TableGroupingState,
  TableSortRule,
} from "@repo/design-system/components/ui/table-toolbar-model";
import type { ComponentProps } from "react";
import { type ListLayout, ListLayoutToggle } from "./list-layout-toggle";
import { LIST_TOOLBAR_FILTER_LABEL } from "./list-toolbar-copy";

export type RenderRangeSubmenu = ComponentProps<
  typeof FilterPopover
>["renderRangeSubmenu"];

export function withListToolbarFilterLabel<
  TStatus extends string,
  TPriority extends string,
>(
  viewModel: TableFiltersViewModel<TStatus, TPriority>
): TableFiltersViewModel<TStatus, TPriority> {
  return {
    ...viewModel,
    labels: { ...viewModel.labels, filterButton: LIST_TOOLBAR_FILTER_LABEL },
  };
}

/**
 * The chip row of the shared toolbar: it shows only while a chip or facet is
 * active, on every page.
 */
export function ListSurfaceActiveFiltersRow<
  TStatus extends string,
  TPriority extends string,
>({
  controller,
  filtersActive,
  renderRangeSubmenu,
  viewModel,
}: {
  controller: TableFiltersController<TStatus, TPriority>;
  filtersActive: boolean | undefined;
  renderRangeSubmenu?: RenderRangeSubmenu;
  viewModel: TableFiltersViewModel<TStatus, TPriority>;
}) {
  const visible =
    filtersActive ?? hasVisibleActiveFilters(controller, viewModel);
  if (!visible) {
    return null;
  }
  return (
    <div className="-mx-4">
      <ActiveFiltersBar
        controller={controller}
        renderRangeSubmenu={renderRangeSubmenu}
        viewModel={viewModel}
      />
    </div>
  );
}

const WIDE_LAYOUT_ITEM_CLASS = "px-2 data-[variant=outline]:h-[26px]";

export type ListSurfaceLayoutToggle = {
  ariaLabel?: string;
  onChange: (layout: ListLayout) => void;
  value: ListLayout;
};

export function ListSurfaceLayoutToggleControl({
  ariaLabel = "Artifact layout",
  iconOnly,
  onChange,
  value,
}: ListSurfaceLayoutToggle & { iconOnly: boolean }) {
  return (
    <ListLayoutToggle
      ariaLabel={ariaLabel}
      className={iconOnly ? "shrink-0" : undefined}
      itemClassName={iconOnly ? undefined : WIDE_LAYOUT_ITEM_CLASS}
      onChange={onChange}
      showLabels={!iconOnly}
      value={value}
    />
  );
}

export type ListSurfaceSortGrouping = {
  allowEmptyGroups?: boolean;

  grouping?: TableGroupingState;

  groupOrderable?: boolean;
  groupOptions?: readonly TableFieldOption[];

  maxGroupLevels?: 1 | 2;

  maxSortRules?: number;
  onClearSort: () => void;
  onGroupingChange?: (grouping: TableGroupingState) => void;
  onSort: (fieldId: string, direction?: SortDirection) => void;

  onSortsChange?: (sorts: readonly TableSortRule[]) => void;
  sortBy: string | null;

  sortClearable?: boolean;
  sortOptions: readonly TableFieldOption[];
  sorts?: readonly TableSortRule[];
};

export function resolveListSurfaceGrouping(
  controls: ListSurfaceSortGrouping | undefined
):
  | {
      grouping: TableGroupingState;
      groupOptions: readonly TableFieldOption[];
      onGroupingChange: (grouping: TableGroupingState) => void;
    }
  | undefined {
  if (
    controls?.grouping === undefined ||
    controls.groupOptions === undefined ||
    controls.onGroupingChange === undefined
  ) {
    return;
  }
  return {
    grouping: controls.grouping,
    groupOptions: controls.groupOptions,
    onGroupingChange: controls.onGroupingChange,
  };
}
