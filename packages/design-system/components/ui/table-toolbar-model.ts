
import type { SortDirection } from "./sortable-column-header";


export type TableFieldOption = {
  id: string;
  label: string;
};

export type TableSortRule = {
  fieldId: string;
  direction: SortDirection;
};

export type TableToggleOption = {
  key: string;
  label: string;
};

export const TableGroupOrder = {
  Custom: "custom",
  Ascending: "asc",
  Descending: "desc",
} as const;
export type TableGroupOrder =
  (typeof TableGroupOrder)[keyof typeof TableGroupOrder];

export const TableSavedViewScope = {
  Personal: "personal",
  Team: "team",
  Project: "project",
} as const;
export type TableSavedViewScope =
  (typeof TableSavedViewScope)[keyof typeof TableSavedViewScope];

export type TableSavedView = {
  id: string;
  name: string;
  scope: TableSavedViewScope;
};

export type TableGroupingLevel = {
  fieldId: string | null;
  order: TableGroupOrder;
  showEmptyGroups: boolean;
};

export type TableGroupingState = {
  primary: TableGroupingLevel;
  secondary: TableGroupingLevel;
};

export const EMPTY_TABLE_GROUPING: TableGroupingState = {
  primary: {
    fieldId: null,
    order: TableGroupOrder.Custom,
    showEmptyGroups: false,
  },
  secondary: {
    fieldId: null,
    order: TableGroupOrder.Ascending,
    showEmptyGroups: false,
  },
};

export function countActiveGroupingLevels(grouping: TableGroupingState): number {
  return (
    Number(grouping.primary.fieldId !== null) +
    Number(grouping.secondary.fieldId !== null)
  );
}

export function removePrimaryGroupingLevel(
  grouping: TableGroupingState
): TableGroupingState {
  if (grouping.secondary.fieldId === null) {
    return { ...grouping, primary: EMPTY_TABLE_GROUPING.primary };
  }
  return {
    primary: grouping.secondary,
    secondary: EMPTY_TABLE_GROUPING.secondary,
  };
}

export function swapGroupingLevels(
  grouping: TableGroupingState
): TableGroupingState {
  if (grouping.secondary.fieldId === null) {
    return grouping;
  }
  return { primary: grouping.secondary, secondary: grouping.primary };
}

export function setPrimaryGroupingField(
  grouping: TableGroupingState,
  fieldId: string | null
): TableGroupingState {
  if (fieldId === null) {
    return EMPTY_TABLE_GROUPING;
  }
  const collides = grouping.secondary.fieldId === fieldId;
  return {
    primary: { ...grouping.primary, fieldId },
    secondary: collides ? EMPTY_TABLE_GROUPING.secondary : grouping.secondary,
  };
}

export function tableGroupingsEqual(
  a: TableGroupingState,
  b: TableGroupingState
): boolean {
  return (
    groupingLevelsEqual(a.primary, b.primary) &&
    groupingLevelsEqual(a.secondary, b.secondary)
  );
}

function groupingLevelsEqual(
  a: TableGroupingLevel,
  b: TableGroupingLevel
): boolean {
  return (
    a.fieldId === b.fieldId &&
    a.order === b.order &&
    a.showEmptyGroups === b.showEmptyGroups
  );
}

export function resolveFieldLabel(
  options: readonly TableFieldOption[],
  fieldId: string | null,
  fallback: string
): string {
  if (fieldId === null) {
    return fallback;
  }
  return options.find((option) => option.id === fieldId)?.label ?? fallback;
}

export function appendTableSort(
  sorts: readonly TableSortRule[],
  fieldId: string,
  direction: SortDirection = "asc"
): TableSortRule[] {
  if (sorts.some((sort) => sort.fieldId === fieldId)) {
    return [...sorts];
  }
  return [...sorts, { direction, fieldId }];
}

export function removeTableSort(
  sorts: readonly TableSortRule[],
  fieldId: string
): TableSortRule[] {
  return sorts.filter((sort) => sort.fieldId !== fieldId);
}

export function setTableSortDirection(
  sorts: readonly TableSortRule[],
  fieldId: string,
  direction: SortDirection
): TableSortRule[] {
  return sorts.map((sort) =>
    sort.fieldId === fieldId ? { ...sort, direction } : sort
  );
}

export function setPrimaryTableSort(
  sorts: readonly TableSortRule[],
  fieldId: string,
  direction: SortDirection
): TableSortRule[] {
  return [
    { direction, fieldId },
    ...sorts.filter((sort) => sort.fieldId !== fieldId),
  ];
}

export function replaceTableSortField(
  sorts: readonly TableSortRule[],
  index: number,
  fieldId: string,
  direction?: SortDirection
): TableSortRule[] {
  const target = sorts[index];
  if (!target) {
    return [...sorts];
  }
  const replaced = { direction: direction ?? target.direction, fieldId };
  return sorts.flatMap((sort, position) => {
    if (position === index) {
      return [replaced];
    }
    return sort.fieldId === fieldId ? [] : [sort];
  });
}

export function moveTableSort(
  sorts: readonly TableSortRule[],
  from: number,
  to: number
): TableSortRule[] {
  const next = [...sorts];
  const [moved] = next.splice(from, 1);
  if (!moved || to < 0 || to > next.length) {
    return [...sorts];
  }
  next.splice(to, 0, moved);
  return next;
}
