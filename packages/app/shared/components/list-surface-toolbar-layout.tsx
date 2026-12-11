"use client";

import { Button } from "@repo/design-system/components/ui/button";
import type { GridTableListSurfaceMode } from "@repo/design-system/components/ui/grid-table-list-surface";
import { GridTableToolbar } from "@repo/design-system/components/ui/grid-table-toolbar";
import { TableCompactViewMenu } from "@repo/design-system/components/ui/table-compact-view-menu-v2";
import { TableGroupMenu } from "@repo/design-system/components/ui/table-group-menu-v2";
import { TableOptionsMenu } from "@repo/design-system/components/ui/table-options-menu-v2";
import { TableSortMenu } from "@repo/design-system/components/ui/table-sort-menu-v2";
import type { TableToggleOption } from "@repo/design-system/components/ui/table-toolbar-model";
import {
  type TableDateRangeOption,
  TableDateRangeToggle,
} from "@repo/design-system/components/ui/table-toolbar-toggles-v2";
import { PlusIcon } from "lucide-react";
import type { ReactNode } from "react";
import {
  type ListSurfaceLayoutToggle,
  ListSurfaceLayoutToggleControl,
  type ListSurfaceSortGrouping,
  resolveListSurfaceGrouping,
} from "./list-surface-toolbar-parts";
import { LIST_TOOLBAR_ADD_FIELD_LABEL } from "./list-toolbar-copy";

/**
 * The layout the list-surface toolbar draws, with its varying pieces handed in
 * as slots (ISS-13035).
 *
 * @see ListSurfaceToolbar the shared shape
 */
export function ListSurfaceToolbarLayout({
  activeFilters,
  columns,
  dateRange,
  dateRangeLabel,
  dateRangeOptions,
  filterPopover,
  framed,
  header,
  layoutToggle,
  leadingSearch,
  leadingTrailing,
  metrics,
  mode,
  onAddField,
  onDateRangeChange,
  onToggleColumn,
  onToggleMetric,
  optionsTrailing,
  primary,
  savedViews,
  sortGrouping,
  sortPlacement = "all",
  trailing,
  visibleColumnIds,
  visibleMetricKeys,
}: {
  activeFilters?: ReactNode;
  columns: readonly TableToggleOption[];

  dateRange?: string;
  dateRangeLabel?: string;
  dateRangeOptions?: readonly TableDateRangeOption[];

  filterPopover: ReactNode;

  framed?: boolean;

  header?: ReactNode;
  layoutToggle?: ListSurfaceLayoutToggle;

  leadingSearch?: ReactNode;
  leadingTrailing?: ReactNode;
  metrics?: readonly TableToggleOption[];
  mode?: GridTableListSurfaceMode;

  onAddField?: () => void;
  onDateRangeChange?: (value: string) => void;
  onToggleColumn: (columnId: string) => void;
  onToggleMetric?: (metricKey: string) => void;
  optionsTrailing?: ReactNode;
  primary?: ReactNode;

  savedViews?: ReactNode;
  sortGrouping?: ListSurfaceSortGrouping;
  sortPlacement?: "all" | "compact";
  trailing?: ReactNode;
  visibleColumnIds: ReadonlySet<string>;
  visibleMetricKeys?: ReadonlySet<string>;
}) {
  const grouping = resolveListSurfaceGrouping(sortGrouping);

  const renderOptionsMenu = (align: "start" | "end") => (
    <TableOptionsMenu
      align={align}
      columns={columns}
      metrics={metrics}
      onToggleColumn={onToggleColumn}
      onToggleMetric={onToggleMetric}
      trailing={optionsTrailing}
      visibleColumnIds={visibleColumnIds}
      visibleMetricKeys={visibleMetricKeys}
    />
  );
  const renderLayoutToggle = (iconOnly: boolean) =>
    layoutToggle ? (
      <ListSurfaceLayoutToggleControl {...layoutToggle} iconOnly={iconOnly} />
    ) : null;
  const toolbar = (
    <GridTableToolbar
      activeFilters={activeFilters}
      compact={
        <>
          {renderLayoutToggle(true)}
          {savedViews}
          {sortGrouping ? (
            <TableCompactViewMenu
              columns={columns}
              grouping={grouping?.grouping}
              groupOptions={grouping?.groupOptions}
              maxGroupLevels={sortGrouping.maxGroupLevels}
              maxSortRules={sortGrouping.maxSortRules}
              metrics={metrics}
              onAddField={onAddField}
              onClearSort={sortGrouping.onClearSort}
              onGroupingChange={grouping?.onGroupingChange}
              onSort={sortGrouping.onSort}
              onSortsChange={sortGrouping.onSortsChange}
              onToggleColumn={onToggleColumn}
              onToggleMetric={onToggleMetric}
              sortBy={sortGrouping.sortBy}
              sortClearable={sortGrouping.sortClearable}
              sortOptions={sortGrouping.sortOptions}
              sorts={sortGrouping.sorts}
              trailing={optionsTrailing}
              visibleColumnIds={visibleColumnIds}
              visibleMetricKeys={visibleMetricKeys}
            />
          ) : (
            renderOptionsMenu("end")
          )}
        </>
      }
      expanded={
        <>
          {renderLayoutToggle(false)}
          {sortGrouping ? (
            <>
              {sortPlacement === "all" ? (
                <TableSortMenu
                  clearable={sortGrouping.sortClearable}
                  maxSortRules={sortGrouping.maxSortRules}
                  onClear={sortGrouping.onClearSort}
                  onSort={sortGrouping.onSort}
                  onSortsChange={sortGrouping.onSortsChange}
                  options={sortGrouping.sortOptions}
                  sortBy={sortGrouping.sortBy}
                  sorts={sortGrouping.sorts}
                />
              ) : null}
              {grouping ? (
                <TableGroupMenu
                  allowEmptyGroups={sortGrouping.allowEmptyGroups}
                  grouping={grouping.grouping}
                  groupOrderable={sortGrouping.groupOrderable}
                  maxGroupLevels={sortGrouping.maxGroupLevels}
                  onGroupingChange={grouping.onGroupingChange}
                  options={grouping.groupOptions}
                />
              ) : null}
            </>
          ) : null}
          {renderOptionsMenu("start")}
          {savedViews}
          {onAddField ? (
            <Button onClick={onAddField} size="sm" variant="outline">
              <PlusIcon />
              {LIST_TOOLBAR_ADD_FIELD_LABEL}
            </Button>
          ) : null}
        </>
      }
      leading={
        <>
          {leadingSearch}
          {dateRange !== undefined && dateRangeOptions && onDateRangeChange ? (
            <TableDateRangeToggle
              label={dateRangeLabel}
              onValueChange={onDateRangeChange}
              options={dateRangeOptions}
              value={dateRange}
            />
          ) : null}
          {leadingTrailing}
          {filterPopover}
        </>
      }
      mode={mode}
      primary={primary}
      trailing={trailing}
    />
  );
  const band = header ? (
    <div className="flex flex-col gap-2">
      {header}
      {toolbar}
    </div>
  ) : (
    toolbar
  );
  return framed ? <div className="border-b px-4 py-3">{band}</div> : band;
}
