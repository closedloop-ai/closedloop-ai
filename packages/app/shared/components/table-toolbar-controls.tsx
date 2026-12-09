"use client";

import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import type { TableCustomFieldDefinition as CustomFieldDefinition } from "@repo/design-system/components/ui/table-add-field-dialog";
import { TableCompactViewMenu } from "@repo/design-system/components/ui/table-compact-view-menu-v2";
import { TableGroupMenu } from "@repo/design-system/components/ui/table-group-menu-v2";
import { TableOptionsMenu } from "@repo/design-system/components/ui/table-options-menu-v2";
import { TableSavedViewsMenu } from "@repo/design-system/components/ui/table-saved-views-menu-v2";
import { TableSortMenu } from "@repo/design-system/components/ui/table-sort-menu-v2";
import type {
  TableFieldOption,
  TableGroupingState,
  TableToggleOption,
} from "@repo/design-system/components/ui/table-toolbar-model";
import {
  type ColumnDefinition,
  resolveColumnCapabilities,
} from "@repo/design-system/lib/column-registry";
import type * as React from "react";
import { LIST_LEAD_COLUMN_LABEL } from "./list-lead-column-label";
import type { ListSurfaceSortGrouping } from "./list-surface-toolbar-parts";

export type TableToolbarSavedView = {
  id: string;
  name: string;
  scope: "personal" | "project" | "team";
};

export type TableToolbarMetricOption = {
  key: string;
  label: string;
};

export type TableToolbarGroupOrder = "custom" | "asc" | "desc";

export type TableToolbarCustomFieldCapabilities = {
  readonly sortable: (field: CustomFieldDefinition) => boolean;
  readonly groupable: (field: CustomFieldDefinition) => boolean;
};

const ALL_CUSTOM_FIELDS_CAPABLE: TableToolbarCustomFieldCapabilities = {
  groupable: () => true,
  sortable: () => true,
};

export function TableToolbarSavedViewsMenu(props: {
  activeViewId: string | null;
  onApply: (viewId: string) => void;
  onSave: (name: string) => void;
  views: readonly TableToolbarSavedView[];
}) {
  return <TableSavedViewsMenu {...props} />;
}

export function TableToolbarSortMenu({
  active,
  columns,
  customFieldCapabilities,
  customFields,
  leadingLabel,
  onClear,
  onSort,
  sortBy,
  sortDirection,
}: {
  active: boolean;
  columns: readonly ColumnDefinition[];
  customFieldCapabilities?: TableToolbarCustomFieldCapabilities;
  customFields: readonly CustomFieldDefinition[];
  leadingLabel?: string;
  onClear: () => void;
  onSort: (column: string, direction: SortDirection) => void;
  sortBy: string;
  sortDirection: SortDirection;
}) {
  return (
    <TableSortMenu
      onClear={onClear}
      onSort={onSort}
      options={buildSortOptions(columns, customFields, {
        customFieldCapabilities,
        leadingLabel,
      })}
      sortBy={active ? sortBy : null}
      {...singleSortRule({
        active,
        onClear,
        onSort,
        sortBy,
        sortDirection,
      })}
    />
  );
}

export function TableToolbarGroupMenu({
  columns,
  customFieldCapabilities,
  customFields,
  groupBy,
  onGroupingChange,
  groupOrder,
  secondaryGroupBy,
  secondaryGroupOrder,
  setGroupBy,
  setGroupOrder,
  setSecondaryGroupBy,
  setSecondaryGroupOrder,
  setShowEmptyGroups,
  setShowEmptySubgroups,
  showEmptyGroups,
  showEmptySubgroups,
}: {
  columns: readonly ColumnDefinition[];
  customFieldCapabilities?: TableToolbarCustomFieldCapabilities;
  customFields: readonly CustomFieldDefinition[];
  groupBy: string;
  groupOrder: TableToolbarGroupOrder;
  secondaryGroupBy: string;
  secondaryGroupOrder: TableToolbarGroupOrder;
  setGroupBy: (groupBy: string) => void;
  setGroupOrder: (order: TableToolbarGroupOrder) => void;
  setSecondaryGroupBy: (groupBy: string) => void;
  setSecondaryGroupOrder: (order: TableToolbarGroupOrder) => void;
  setShowEmptyGroups: (show: boolean) => void;
  setShowEmptySubgroups: (show: boolean) => void;
  showEmptyGroups: boolean;
  showEmptySubgroups: boolean;
  onGroupingChange?: (grouping: TableGroupingState) => void;
}) {
  return (
    <TableGroupMenu
      grouping={buildGrouping({
        groupBy,
        groupOrder,
        secondaryGroupBy,
        secondaryGroupOrder,
        showEmptyGroups,
        showEmptySubgroups,
      })}
      onGroupingChange={(next) =>
        onGroupingChange
          ? onGroupingChange(next)
          : applyGrouping(next, {
              setGroupBy,
              setGroupOrder,
              setSecondaryGroupBy,
              setSecondaryGroupOrder,
              setShowEmptyGroups,
              setShowEmptySubgroups,
            })
      }
      options={buildGroupOptions(
        columns,
        customFields,
        customFieldCapabilities
      )}
    />
  );
}

export function TableToolbarOptionsMenu({
  columnIds,
  columns,
  customFields,
  metricDefinitions,
  metricKeys,
  setColumnIds,
  setMetricKeys,
  trailing,
}: {
  columnIds: Set<string>;
  columns: readonly ColumnDefinition[];
  customFields: readonly CustomFieldDefinition[];
  metricDefinitions: readonly TableToolbarMetricOption[];
  metricKeys: Set<string>;
  setColumnIds: React.Dispatch<React.SetStateAction<Set<string>>>;
  setMetricKeys: React.Dispatch<React.SetStateAction<Set<string>>>;
  trailing?: React.ReactNode;
}) {
  return (
    <TableOptionsMenu
      columns={buildColumnOptions(columns, customFields)}
      metrics={buildMetricOptions(metricDefinitions)}
      onToggleColumn={(key) => toggleSetValue(setColumnIds, key)}
      onToggleMetric={(key) => toggleSetValue(setMetricKeys, key)}
      trailing={trailing}
      visibleColumnIds={columnIds}
      visibleMetricKeys={metricKeys}
    />
  );
}

export function TableToolbarViewMenu({
  columnIds,
  columns,
  customFieldCapabilities,
  customFields,
  groupBy,
  leadingLabel,
  metricDefinitions,
  metricKeys,
  onAddField,
  onClearSort,
  onSort,
  secondaryGroupBy,
  setColumnIds,
  setGroupBy,
  setMetricKeys,
  setSecondaryGroupBy,
  showAddFieldButton,
  sortBy,
  trailing,
}: {
  columnIds: Set<string>;
  columns: readonly ColumnDefinition[];
  customFieldCapabilities?: TableToolbarCustomFieldCapabilities;
  customFields: readonly CustomFieldDefinition[];
  groupBy: string;
  leadingLabel?: string;
  metricDefinitions: readonly TableToolbarMetricOption[];
  metricKeys: Set<string>;
  onAddField: () => void;
  onClearSort: () => void;
  onSort: (column: string) => void;
  secondaryGroupBy: string;
  setColumnIds: React.Dispatch<React.SetStateAction<Set<string>>>;
  setGroupBy: (groupBy: string) => void;
  setMetricKeys: React.Dispatch<React.SetStateAction<Set<string>>>;
  setSecondaryGroupBy: (groupBy: string) => void;
  showAddFieldButton: boolean;
  sortBy: string;
  trailing?: React.ReactNode;
}) {
  return (
    <TableCompactViewMenu
      columns={buildColumnOptions(columns, customFields)}
      grouping={buildGrouping({
        groupBy,
        groupOrder: "custom",
        secondaryGroupBy,
        secondaryGroupOrder: "asc",
        showEmptyGroups: false,
        showEmptySubgroups: false,
      })}
      groupOptions={buildGroupOptions(
        columns,
        customFields,
        customFieldCapabilities
      )}
      metrics={buildMetricOptions(metricDefinitions)}
      onAddField={showAddFieldButton ? onAddField : undefined}
      onClearSort={onClearSort}
      onGroupingChange={(next) => {
        setGroupBy(next.primary.fieldId ?? "none");
        setSecondaryGroupBy(next.secondary.fieldId ?? "none");
      }}
      onSort={onSort}
      onToggleColumn={(key) => toggleSetValue(setColumnIds, key)}
      onToggleMetric={(key) => toggleSetValue(setMetricKeys, key)}
      sortBy={sortBy === "none" ? null : sortBy}
      sortOptions={buildSortOptions(columns, customFields, {
        customFieldCapabilities,
        leadingLabel,
      })}
      trailing={trailing}
      visibleColumnIds={columnIds}
      visibleMetricKeys={metricKeys}
    />
  );
}

export function buildToolbarSortGrouping({
  columns,
  customFieldCapabilities,
  customFields,
  groupBy,
  groupOrder,
  leadingLabel,
  onClearSort,
  onSort,
  secondaryGroupBy,
  secondaryGroupOrder,
  showEmptyGroups,
  showEmptySubgroups,
  sortActive,
  sortBy,
  sortDirection,
  ...groupingWrites
}: {
  columns: readonly ColumnDefinition[];
  customFieldCapabilities?: TableToolbarCustomFieldCapabilities;
  customFields: readonly CustomFieldDefinition[];
  groupBy: string;
  groupOrder: TableToolbarGroupOrder;
  leadingLabel?: string;
  onClearSort: () => void;
  onSort: (column: string, direction: SortDirection) => void;
  secondaryGroupBy: string;
  secondaryGroupOrder: TableToolbarGroupOrder;
  showEmptyGroups: boolean;
  showEmptySubgroups: boolean;
  sortActive: boolean;
  sortBy: string;
  sortDirection: SortDirection;
} & ToolbarGroupingWrites): ListSurfaceSortGrouping {
  return {
    grouping: buildGrouping({
      groupBy,
      groupOrder,
      secondaryGroupBy,
      secondaryGroupOrder,
      showEmptyGroups,
      showEmptySubgroups,
    }),
    groupOptions: buildGroupOptions(
      columns,
      customFields,
      customFieldCapabilities
    ),
    onClearSort,
    onGroupingChange:
      "onGroupingChange" in groupingWrites
        ? groupingWrites.onGroupingChange
        : (next) => applyGrouping(next, groupingWrites),
    onSort: (column, direction = "asc") => onSort(column, direction),
    ...singleSortRule({
      active: sortActive,
      onClear: onClearSort,
      onSort,
      sortBy,
      sortDirection,
    }),
    sortBy: sortActive ? sortBy : null,
    sortOptions: buildSortOptions(columns, customFields, {
      customFieldCapabilities,
      leadingLabel,
    }),
  };
}

export function toggleSetValue(
  setter: React.Dispatch<React.SetStateAction<Set<string>>>,
  key: string
) {
  setter((current) => {
    const next = new Set(current);
    if (next.has(key)) {
      next.delete(key);
    } else {
      next.add(key);
    }
    return next;
  });
}

export function buildSortOptions(
  columns: readonly ColumnDefinition[],
  customFields: readonly CustomFieldDefinition[],
  options: {
    customFieldCapabilities?: TableToolbarCustomFieldCapabilities;
    leadingLabel?: string;
  }
): TableFieldOption[] {
  const {
    customFieldCapabilities = ALL_CUSTOM_FIELDS_CAPABLE,
    leadingLabel = LIST_LEAD_COLUMN_LABEL,
  } = options;
  return [
    {
      id: "name",
      label: leadingLabel,
    },
    ...columns
      .filter((column) => column.sortable)
      .map((column) => ({
        id: column.id,
        label: column.label,
      })),
    ...customFields.filter(customFieldCapabilities.sortable).map((field) => ({
      id: field.id,
      label: field.label,
    })),
  ];
}

export function buildGroupOptions(
  columns: readonly ColumnDefinition[],
  customFields: readonly CustomFieldDefinition[],
  customFieldCapabilities: TableToolbarCustomFieldCapabilities = ALL_CUSTOM_FIELDS_CAPABLE
): TableFieldOption[] {
  return [
    ...columns.filter((column) => column.groupable),
    ...customFields.filter(customFieldCapabilities.groupable),
  ].map(({ id, label }) => ({ id, label }));
}

export function buildColumnOptions(
  columns: readonly ColumnDefinition[],
  customFields: readonly CustomFieldDefinition[]
): TableToggleOption[] {
  const hideable = columns.filter(
    (column) => resolveColumnCapabilities(column).hideable
  );
  return [
    ...hideable.filter((column) => column.id !== "tags"),
    ...customFields,
    ...hideable.filter((column) => column.id === "tags"),
  ].map(({ id, label }) => ({ key: id, label }));
}

export function buildMetricOptions(
  metrics: readonly TableToolbarMetricOption[]
): TableToggleOption[] {
  return metrics.map((metric) => ({ key: metric.key, label: metric.label }));
}

export function buildGrouping({
  groupBy,
  groupOrder,
  secondaryGroupBy,
  secondaryGroupOrder,
  showEmptyGroups,
  showEmptySubgroups,
}: {
  groupBy: string;
  groupOrder: TableToolbarGroupOrder;
  secondaryGroupBy: string;
  secondaryGroupOrder: TableToolbarGroupOrder;
  showEmptyGroups: boolean;
  showEmptySubgroups: boolean;
}): TableGroupingState {
  return {
    primary: {
      fieldId: groupBy === "none" ? null : groupBy,
      order: groupOrder,
      showEmptyGroups,
    },
    secondary: {
      fieldId: secondaryGroupBy === "none" ? null : secondaryGroupBy,
      order: secondaryGroupOrder,
      showEmptyGroups: showEmptySubgroups,
    },
  };
}

export function applyGrouping(
  grouping: TableGroupingState,
  setters: ToolbarGroupingLevelSetters
) {
  setters.setGroupBy(grouping.primary.fieldId ?? "none");
  setters.setGroupOrder(grouping.primary.order);
  setters.setShowEmptyGroups(grouping.primary.showEmptyGroups);
  setters.setSecondaryGroupBy(grouping.secondary.fieldId ?? "none");
  setters.setSecondaryGroupOrder(grouping.secondary.order);
  setters.setShowEmptySubgroups(grouping.secondary.showEmptyGroups);
}

function singleSortRule({
  active,
  onClear,
  onSort,
  sortBy,
  sortDirection,
}: {
  active: boolean;
  onClear: () => void;
  onSort: (column: string, direction: SortDirection) => void;
  sortBy: string;
  sortDirection: SortDirection;
}) {
  return {
    maxSortRules: 1,
    onSortsChange: (
      rules: readonly { fieldId: string; direction: SortDirection }[]
    ) => {
      const [rule] = rules;
      if (rule) {
        onSort(rule.fieldId, rule.direction);
      } else {
        onClear();
      }
    },
    sorts: active ? [{ direction: sortDirection, fieldId: sortBy }] : [],
  };
}

type ToolbarGroupingLevelSetters = {
  setGroupBy: (groupBy: string) => void;
  setGroupOrder: (order: TableToolbarGroupOrder) => void;
  setSecondaryGroupBy: (groupBy: string) => void;
  setSecondaryGroupOrder: (order: TableToolbarGroupOrder) => void;
  setShowEmptyGroups: (show: boolean) => void;
  setShowEmptySubgroups: (show: boolean) => void;
};

type ToolbarGroupingWrites =
  | { onGroupingChange: (grouping: TableGroupingState) => void }
  | (ToolbarGroupingLevelSetters & { onGroupingChange?: never });
