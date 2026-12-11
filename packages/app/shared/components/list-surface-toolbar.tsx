"use client";

import { FilterPopover } from "@repo/design-system/components/ui/filter-popover";
import type { GridTableListSurfaceMode } from "@repo/design-system/components/ui/grid-table-list-surface";
import type {
  TableFiltersController,
  TableFiltersViewModel,
} from "@repo/design-system/components/ui/table-filters";
import type { TableToggleOption } from "@repo/design-system/components/ui/table-toolbar-model";
import type { TableDateRangeOption } from "@repo/design-system/components/ui/table-toolbar-toggles-v2";
import type { ComponentProps, ReactNode } from "react";
import { ListSurfaceToolbarLayout } from "./list-surface-toolbar-layout";
import {
  ListSurfaceActiveFiltersRow,
  type ListSurfaceLayoutToggle,
  type ListSurfaceSortGrouping,
  withListToolbarFilterLabel,
} from "./list-surface-toolbar-parts";
import {
  ListToolbarSearch,
  type ListToolbarSearchControl,
} from "./list-toolbar-search";

/**
 * ISS-13007: the ONE toolbar Documents, Issues, Projects, Project Detail,
 * Sessions and Branches render. What those pages have
 * and Sessions and Branches do not (the List/Board toggle, saved views, Add
 * field, a controlled filter menu) arrive as omitted-by-default props, so a page
 * supplies its fields and data and never its own layout.
 *
 * It reads no flag (ISS-13035).
 */
export function ListSurfaceToolbar<
  TStatus extends string = string,
  TPriority extends string = string,
>({
  activeFiltersViewModel,
  columns,
  dateRange,
  dateRangeLabel,
  dateRangeOptions,
  filterController,
  filterMenu,
  filtersActive,
  framed,
  filterViewModel,
  header,
  layoutToggle,
  leadingTrailing,
  metrics,
  mode,
  onClearFilters,
  onAddField,
  onDateRangeChange,
  onToggleColumn,
  onToggleMetric,
  optionsTrailing,
  primary,
  savedViews,
  search,
  sortGrouping,
  trailing,
  visibleColumnIds,
  visibleMetricKeys,
}: ListSurfaceToolbarProps<TStatus, TPriority>) {
  const barViewModel = activeFiltersViewModel ?? filterViewModel;
  return (
    <ListSurfaceToolbarLayout
      activeFilters={
        <ListSurfaceActiveFiltersRow
          controller={filterController}
          filtersActive={filtersActive}
          renderRangeSubmenu={filterMenu?.renderRangeSubmenu}
          viewModel={barViewModel}
        />
      }
      columns={columns}
      dateRange={dateRange}
      dateRangeLabel={dateRangeLabel}
      dateRangeOptions={dateRangeOptions}
      filterPopover={
        <FilterPopover
          controller={filterController}
          onClear={onClearFilters}
          viewModel={withListToolbarFilterLabel(filterViewModel)}
          {...filterMenu}
        />
      }
      framed={framed}
      header={header}
      layoutToggle={layoutToggle}
      leadingSearch={
        search ? (
          <ListToolbarSearch onChange={search.onChange} value={search.value} />
        ) : null
      }
      leadingTrailing={leadingTrailing}
      metrics={metrics}
      mode={mode}
      onAddField={onAddField}
      onDateRangeChange={onDateRangeChange}
      onToggleColumn={onToggleColumn}
      onToggleMetric={onToggleMetric}
      optionsTrailing={optionsTrailing}
      primary={primary}
      savedViews={savedViews}
      sortGrouping={sortGrouping}
      trailing={trailing}
      visibleColumnIds={visibleColumnIds}
      visibleMetricKeys={visibleMetricKeys}
    />
  );
}

export type ListSurfaceToolbarProps<
  TStatus extends string = string,
  TPriority extends string = string,
> = {
  activeFiltersViewModel?: TableFiltersViewModel<TStatus, TPriority>;
  columns: readonly TableToggleOption[];

  dateRange?: string;

  dateRangeLabel?: string;
  dateRangeOptions?: readonly TableDateRangeOption[];
  filterController: TableFiltersController<TStatus, TPriority>;

  filterMenu?: Pick<
    ComponentProps<typeof FilterPopover>,
    "onOpenChange" | "open" | "renderRangeSubmenu"
  >;

  filtersActive?: boolean;

  framed?: boolean;
  filterViewModel: TableFiltersViewModel<TStatus, TPriority>;

  header?: ReactNode;

  layoutToggle?: ListSurfaceLayoutToggle;

  leadingTrailing?: ReactNode;

  metrics?: readonly TableToggleOption[];

  mode?: GridTableListSurfaceMode;

  onClearFilters?: () => void;

  onAddField?: () => void;
  onDateRangeChange?: (value: string) => void;
  onToggleColumn: (columnId: string) => void;
  onToggleMetric?: (metricKey: string) => void;

  optionsTrailing?: ReactNode;

  primary?: ReactNode;

  savedViews?: ReactNode;

  search?: ListToolbarSearchControl;

  sortGrouping?: ListSurfaceSortGrouping;

  trailing?: ReactNode;
  visibleColumnIds: ReadonlySet<string>;
  visibleMetricKeys?: ReadonlySet<string>;
};
