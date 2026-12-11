"use client";

import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import type { TableGroupingState } from "@repo/design-system/components/ui/table-toolbar-model";
import type { ComponentProps } from "react";
import {
  ARTIFACT_DATE_FILTER_LABEL,
  ARTIFACT_DATE_RANGE_OPTIONS,
} from "../../shared/components/generic-artifact-surface/preview/components/artifact-date-dimension";
import { LIST_LEAD_COLUMN_LABEL } from "../../shared/components/list-lead-column-label";
import { ListSurfaceToolbar } from "../../shared/components/list-surface-toolbar";
import type { ListToolbarSearchControl } from "../../shared/components/list-toolbar-search";
import {
  buildColumnOptions,
  buildToolbarSortGrouping,
  type TableToolbarGroupOrder,
  TableToolbarSavedViewsMenu,
  toggleSetValue,
} from "../../shared/components/table-toolbar-controls";
import type { ProjectsDateRange } from "../hooks/use-projects-date-range";
import {
  PROJECT_SUMMARY_COLUMNS,
  PROJECT_SUMMARY_TOOLBAR_FIELDS,
} from "../lib/project-summary-columns";
import type {
  ProjectFilterController,
  ProjectFilterViewModel,
} from "../lib/project-summary-filter-model";
import type { ProjectLayout } from "../lib/project-summary-view";

type SavedViewsProps = ComponentProps<typeof TableToolbarSavedViewsMenu>;

const NO_CUSTOM_FIELDS: [] = [];

/**
 * ISS-13007: the Projects list header, handed to the one shared list
 * toolbar. It supplies the Projects fields and state only.
 */
export function ProjectListSharedToolbar({
  dateRange,
  filterController,
  filterMenu,
  filterViewModel,
  groupBy,
  groupOrder,
  layout,
  onClearFilters,
  onClearSort,
  onGroupingChange,
  onLayoutChange,
  onSort,
  savedViews,
  search,
  secondaryGroupBy,
  secondaryGroupOrder,
  setVisibleColumnIds,
  showEmptyGroups,
  showEmptySubgroups,
  sortActive,
  sortBy,
  sortDir,
  visibleColumnIds,
}: {
  dateRange?: ProjectsDateRange;
  filterController: ProjectFilterController;
  filterMenu: { onOpenChange: (open: boolean) => void; open: boolean };
  filterViewModel: ProjectFilterViewModel;
  groupBy: string;
  groupOrder: TableToolbarGroupOrder;
  layout: ProjectLayout;
  onClearFilters: () => void;
  onClearSort: () => void;

  onGroupingChange: (grouping: TableGroupingState) => void;
  onLayoutChange: (layout: ProjectLayout) => void;
  onSort: (column: string, direction?: SortDirection) => void;
  savedViews: SavedViewsProps;
  search?: ListToolbarSearchControl;
  secondaryGroupBy: string;
  secondaryGroupOrder: TableToolbarGroupOrder;
  setVisibleColumnIds: React.Dispatch<React.SetStateAction<Set<string>>>;
  showEmptyGroups: boolean;
  showEmptySubgroups: boolean;
  sortActive: boolean;
  sortBy: string;
  sortDir: SortDirection;
  visibleColumnIds: Set<string>;
}) {
  return (
    <ListSurfaceToolbar
      columns={buildColumnOptions(PROJECT_SUMMARY_COLUMNS, NO_CUSTOM_FIELDS)}
      dateRange={dateRange?.range}
      dateRangeLabel={dateRange ? ARTIFACT_DATE_FILTER_LABEL : undefined}
      dateRangeOptions={dateRange ? ARTIFACT_DATE_RANGE_OPTIONS : undefined}
      filterController={filterController}
      filterMenu={filterMenu}
      filterViewModel={filterViewModel}
      framed
      layoutToggle={{
        ariaLabel: PROJECT_LAYOUT_LABEL,
        onChange: onLayoutChange,
        value: layout,
      }}
      onClearFilters={onClearFilters}
      onDateRangeChange={dateRange?.setRange}
      onToggleColumn={(key) => toggleSetValue(setVisibleColumnIds, key)}
      savedViews={<TableToolbarSavedViewsMenu {...savedViews} />}
      search={search}
      sortGrouping={buildToolbarSortGrouping({
        columns: PROJECT_SUMMARY_TOOLBAR_FIELDS,
        customFields: NO_CUSTOM_FIELDS,
        groupBy,
        groupOrder,
        leadingLabel: LIST_LEAD_COLUMN_LABEL,
        onClearSort,
        onGroupingChange,
        onSort,
        secondaryGroupBy,
        secondaryGroupOrder,
        showEmptyGroups,
        showEmptySubgroups,
        sortActive,
        sortBy,
        sortDirection: sortDir,
      })}
      visibleColumnIds={visibleColumnIds}
    />
  );
}

const PROJECT_LAYOUT_LABEL = "Project layout";
