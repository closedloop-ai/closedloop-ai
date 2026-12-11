"use client";

import { ListSurfaceToolbar } from "@repo/app/shared/components/list-surface-toolbar";
import type { ListSurfaceSortGrouping } from "@repo/app/shared/components/list-surface-toolbar-parts";
import type {
  TableFiltersController,
  TableFiltersViewModel,
} from "@repo/design-system/components/ui/table-filters";
import { TableResetViewMenuItem } from "@repo/design-system/components/ui/table-options-menu-v2";
import { TableSavedViewsMenu } from "@repo/design-system/components/ui/table-saved-views-menu-v2";
import type { TableToggleOption } from "@repo/design-system/components/ui/table-toolbar-model";
import type { TableDateRangeOption } from "@repo/design-system/components/ui/table-toolbar-toggles-v2";
import type { ReactNode } from "react";
import { TimezoneModeFilter } from "../../../shared/components/timezone-mode-filter";
import {
  DEFAULT_TIMEZONE_MODE,
  type TimezoneMode,
} from "../../../shared/lib/date-window-timezone-mode";
import type { SessionsSavedViewsController } from "./sessions-list-saved-views";
import { sessionsSavedViewOptions } from "./sessions-list-saved-views";

export function SessionsListToolbarV2({
  activeFiltersViewModel,
  columns,
  dateRange,
  dateRangeOptions,
  timezoneMode = DEFAULT_TIMEZONE_MODE,
  onTimezoneModeChange,
  filterController,
  filterViewModel,
  hiddenSummaryCardIds,
  exportItem,
  onAddField,
  onClearFilters,
  onDateRangeChange,
  onResetView,
  onToggleColumn,
  onToggleSummaryCard,
  savedViews,
  onApplySavedView,
  onSaveView,
  sortGrouping,
  summaryCards,
  toolbarPrimary,
  toolbarTrailing,
  visibleColumnIds,
}: {
  activeFiltersViewModel?: TableFiltersViewModel;
  columns: readonly TableToggleOption[];
  dateRange: string;
  dateRangeOptions: readonly TableDateRangeOption[];
  timezoneMode?: TimezoneMode;
  onTimezoneModeChange?: (mode: TimezoneMode) => void;
  filterController: TableFiltersController;
  filterViewModel: TableFiltersViewModel;
  hiddenSummaryCardIds: ReadonlySet<string>;
  exportItem?: ReactNode;
  onAddField?: () => void;
  onClearFilters?: () => void;
  onDateRangeChange: (value: string) => void;
  onResetView?: () => void;
  onToggleColumn: (columnId: string) => void;
  onToggleSummaryCard?: (cardId: string) => void;
  savedViews?: SessionsSavedViewsController;
  onApplySavedView?: (viewId: string) => void;
  onSaveView?: (name: string) => void;
  sortGrouping?: ListSurfaceSortGrouping;
  summaryCards?: readonly TableToggleOption[];
  toolbarPrimary?: ReactNode;
  toolbarTrailing?: ReactNode;
  visibleColumnIds: ReadonlySet<string>;
}) {
  const visibleSummaryCardIds = new Set(
    (summaryCards ?? [])
      .map((card) => card.key)
      .filter((cardId) => !hiddenSummaryCardIds.has(cardId))
  );
  const viewMenuTrailing = (
    <>
      {exportItem}
      {onResetView ? <TableResetViewMenuItem onSelect={onResetView} /> : null}
    </>
  );
  return (
    <ListSurfaceToolbar
      activeFiltersViewModel={activeFiltersViewModel}
      columns={columns}
      dateRange={dateRange}
      dateRangeOptions={dateRangeOptions}
      filterController={filterController}
      filterViewModel={filterViewModel}
      leadingTrailing={
        onTimezoneModeChange === undefined ? null : (
          <TimezoneModeFilter
            onChange={onTimezoneModeChange}
            value={timezoneMode}
          />
        )
      }
      metrics={summaryCards}
      onAddField={onAddField}
      onClearFilters={onClearFilters}
      onDateRangeChange={onDateRangeChange}
      onToggleColumn={onToggleColumn}
      onToggleMetric={onToggleSummaryCard}
      optionsTrailing={viewMenuTrailing}
      primary={toolbarPrimary}
      savedViews={renderSavedViewsMenu({
        onApplySavedView,
        onSaveView,
        savedViews,
      })}
      sortGrouping={sortGrouping}
      trailing={toolbarTrailing}
      visibleColumnIds={visibleColumnIds}
      visibleMetricKeys={visibleSummaryCardIds}
    />
  );
}

function renderSavedViewsMenu({
  onApplySavedView,
  onSaveView,
  savedViews,
}: {
  onApplySavedView?: (viewId: string) => void;
  onSaveView?: (name: string) => void;
  savedViews?: SessionsSavedViewsController;
}): ReactNode {
  if (!(savedViews && onApplySavedView && onSaveView)) {
    return null;
  }
  return (
    <TableSavedViewsMenu
      activeViewId={savedViews.activeViewId}
      onApply={onApplySavedView}
      onSave={onSaveView}
      views={sessionsSavedViewOptions(savedViews)}
    />
  );
}
