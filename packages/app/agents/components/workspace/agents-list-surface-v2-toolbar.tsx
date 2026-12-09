"use client";

import {
  AgentComponentGroupBy,
  AgentComponentSortDir,
} from "@repo/api/src/types/agent-component";
import type { GridTableListSurfaceMode } from "@repo/design-system/components/ui/grid-table-list-surface";
import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import { TableResetViewMenuItem } from "@repo/design-system/components/ui/table-options-menu-v2";
import {
  EMPTY_TABLE_GROUPING,
  type TableFieldOption,
  type TableGroupingState,
  type TableSortRule,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { ListSurfaceToolbar } from "../../../shared/components/list-surface-toolbar";
import type { ListSurfaceSortGrouping } from "../../../shared/components/list-surface-toolbar-parts";
import { useFeatureFlagEnabledOptional } from "../../../shared/feature-flags/use-feature-flag-enabled";
import {
  buildFacetOnlyFiltersViewModel,
  NOOP_TABLE_FILTERS_CONTROLLER,
} from "../../../shared/lib/facet-filter";
import { AGENTS_TYPE_TAB_OVERFLOW_FEATURE_FLAG_KEY } from "../../../shared/lib/feature-flags";
import { parseDateRange } from "../../../shared/lib/format-utils";
import { TABLE_DATE_RANGE_OPTIONS } from "../../../shared/lib/table-date-range-options";
import { AGENT_COMPONENT_TOGGLEABLE_COLUMNS } from "../../hooks/use-agent-components-view-state";
import type { AgentsListSurfaceV2ViewModel } from "../../hooks/use-agents-list-surface-v2-view-model";
import { USAGE_AGENTS_DEFAULT_SORT } from "../../lib/agents-saved-view-migration";
import { AGENTS_TYPE_TAB_OPTIONS } from "../../lib/agents-type-tab-vocabulary";
import { agentComponentFilterFacetGroups } from "./agent-component-filter-adapter";
import { AGENTS_SORTABLE_FIELDS } from "./agents-table-columns";
import { AgentsTypeTabStrip } from "./agents-type-tab-strip";

export function AgentsListSurfaceV2Toolbar({
  mode,
  model,
}: {
  mode?: GridTableListSurfaceMode;
  model: AgentsListSurfaceV2ViewModel;
}) {
  return (
    <ListSurfaceToolbar
      columns={AGENTS_TOOLBAR_COLUMNS}
      dateRange={model.timeRange}
      dateRangeOptions={TABLE_DATE_RANGE_OPTIONS}
      filterController={NOOP_TABLE_FILTERS_CONTROLLER}
      filterViewModel={buildFacetOnlyFiltersViewModel(
        agentComponentFilterFacetGroups(
          model.facets,
          model.filters,
          model.onFiltersUpdate
        )
      )}
      header={
        <AgentsTypeTabsRow
          onValueChange={model.onKindTabChange}
          value={model.activeKindTab}
        />
      }
      mode={mode}
      onClearFilters={model.onClearFilters}
      onDateRangeChange={(next) =>
        model.onTimeRangeChange(parseDateRange(next))
      }
      onToggleColumn={(columnId) => toggleAgentsColumn(columnId, model)}
      optionsTrailing={<TableResetViewMenuItem onSelect={model.onResetView} />}
      search={{
        onChange: (search) =>
          model.onFiltersUpdate((current) => ({ ...current, search })),
        value: model.filters.search,
      }}
      sortGrouping={agentsSortGrouping(model)}
      visibleColumnIds={model.visibleColumns}
    />
  );
}

function AgentsTypeTabsRow({
  onValueChange,
  value,
}: {
  onValueChange: (value: string) => void;
  value: string;
}) {
  const overflowMenuEnabled = useFeatureFlagEnabledOptional(
    AGENTS_TYPE_TAB_OVERFLOW_FEATURE_FLAG_KEY
  );

  if (overflowMenuEnabled) {
    return (
      <AgentsTypeTabStrip
        framed={false}
        onValueChange={onValueChange}
        options={AGENTS_TYPE_TAB_OPTIONS}
        overflowMenuEnabled
        value={value}
      />
    );
  }
  return (
    <AgentsTypeTabStrip
      framed={false}
      onValueChange={onValueChange}
      options={AGENTS_TYPE_TAB_OPTIONS}
      value={value}
    />
  );
}

const AGENTS_TOOLBAR_COLUMNS = AGENT_COMPONENT_TOGGLEABLE_COLUMNS.map(
  (column) => ({ key: column.id, label: column.label })
);

const AGENTS_GROUP_BY_OPTIONS: readonly {
  id: AgentComponentGroupBy;
  label: string;
}[] = [
  AgentComponentGroupBy.Type,
  AgentComponentGroupBy.Collaborators,
  AgentComponentGroupBy.Harness,
].map((id) => ({ id, label: agentsColumnLabel(id) }));
const AGENTS_GROUP_OPTIONS: readonly TableFieldOption[] =
  AGENTS_GROUP_BY_OPTIONS;

function agentsSortGrouping(
  model: AgentsListSurfaceV2ViewModel
): ListSurfaceSortGrouping {
  const sorts: readonly TableSortRule[] = [
    { direction: model.sortDir, fieldId: model.sortKey },
  ];
  const applySort = (fieldId: string, direction: SortDirection = "asc") =>
    model.onSort(
      fieldId,
      direction === "desc"
        ? AgentComponentSortDir.Desc
        : AgentComponentSortDir.Asc
    );
  return {
    allowEmptyGroups: false,
    grouping: agentsGroupingState(model.groupBy),
    groupOptions: AGENTS_GROUP_OPTIONS,
    groupOrderable: false,
    maxGroupLevels: 1,
    maxSortRules: 1,
    onClearSort: model.onClearSort,
    onGroupingChange: (grouping) =>
      model.onGroupByChange(agentsGroupByOf(grouping)),
    onSort: applySort,
    onSortsChange: (next) => {
      const [primary] = next;
      if (primary) {
        applySort(primary.fieldId, primary.direction);
        return;
      }
      model.onClearSort();
    },
    sortBy: model.sortKey,
    sortClearable: !isAgentsDefaultSort(model),
    sortOptions: AGENTS_SORTABLE_FIELDS,
    sorts,
  };
}

function agentsGroupingState(
  groupBy: AgentComponentGroupBy
): TableGroupingState {
  return {
    ...EMPTY_TABLE_GROUPING,
    primary: {
      ...EMPTY_TABLE_GROUPING.primary,
      fieldId: groupBy === AgentComponentGroupBy.None ? null : groupBy,
    },
  };
}

function agentsGroupByOf(grouping: TableGroupingState): AgentComponentGroupBy {
  const option = AGENTS_GROUP_BY_OPTIONS.find(
    (candidate) => candidate.id === grouping.primary.fieldId
  );
  return option ? option.id : AgentComponentGroupBy.None;
}

function toggleAgentsColumn(
  columnId: string,
  model: AgentsListSurfaceV2ViewModel
): void {
  const column = AGENT_COMPONENT_TOGGLEABLE_COLUMNS.find(
    (candidate) => candidate.id === columnId
  );
  if (column) {
    model.onToggleColumn(column.id);
  }
}

function agentsColumnLabel(id: string): string {
  return (
    AGENT_COMPONENT_TOGGLEABLE_COLUMNS.find((column) => column.id === id)
      ?.label ?? id
  );
}

function isAgentsDefaultSort(model: AgentsListSurfaceV2ViewModel): boolean {
  return (
    model.sortKey === USAGE_AGENTS_DEFAULT_SORT.sortKey &&
    model.sortDir === USAGE_AGENTS_DEFAULT_SORT.sortDir
  );
}
