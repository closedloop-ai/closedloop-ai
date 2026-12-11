
import type { GridTableV2Group } from "./grid-table-v2-types";

export const FIRST_TREE_LEVEL = 1;

/** The roots a grid draws, including roots inside nested groups. */
export function gridRootItems<T>(
  items: readonly T[],
  groups: readonly GridTableV2Group<T>[] | undefined
): T[] {
  if (!groups) {
    return [...items];
  }
  return groups.flatMap((group) => [
    ...group.items,
    ...gridRootItems([], group.subgroups ?? []),
  ]);
}

export type GridTreeRowMeta = {
  level: number;
  posInSet: number;
  setSize: number;
  hasChildren: boolean;
  isExpanded: boolean;
};

export type GridRenderRow<T> = {
  item: T;
  rowId: string;
  tree: GridTreeRowMeta | null;
};

export function flattenRenderRows<T>({
  expandedRowIds,
  getChildren,
  getRowId,
  items,
  visited,
}: {
  items: readonly T[];
  getRowId: (item: T) => string;
  getChildren?: (item: T) => readonly T[] | undefined;
  expandedRowIds?: ExpandedRowLookup;
  visited?: Set<string>;
}): GridRenderRow<T>[] {
  if (getChildren === undefined) {
    return items.map((item) => ({ item, rowId: getRowId(item), tree: null }));
  }
  const rows: GridRenderRow<T>[] = [];
  appendTreeRows({
    expandedRowIds: expandedRowIds ?? EMPTY_ROW_IDS,
    getChildren,
    getRowId,
    items,
    level: FIRST_TREE_LEVEL,
    rows,
    visited: visited ?? new Set<string>(),
  });
  return rows;
}

export function treeRowAriaProps(tree: GridTreeRowMeta | null): {
  "aria-level"?: number;
  "aria-posinset"?: number;
  "aria-setsize"?: number;
  "aria-expanded"?: boolean;
} {
  if (tree === null) {
    return {};
  }
  return {
    "aria-level": tree.level,
    "aria-posinset": tree.posInSet,
    "aria-setsize": tree.setSize,
    ...(tree.hasChildren ? { "aria-expanded": tree.isExpanded } : {}),
  };
}

export function collectExpandableRowIds<T>({
  getChildren,
  getRowId,
  items,
}: {
  items: readonly T[];
  getRowId: (item: T) => string;
  getChildren: (item: T) => readonly T[] | undefined;
}): Set<string> {
  const expandable = new Set<string>();
  appendExpandableRowIds({
    expandable,
    getChildren,
    getRowId,
    items,
    visited: new Set<string>(),
  });
  return expandable;
}

export function nextExpandedRowIds({
  expandableRowIds,
  expanded,
  previous,
  rowId,
}: {
  previous: ReadonlySet<string>;
  rowId: string;
  expanded: boolean;
  expandableRowIds: ReadonlySet<string>;
}): Set<string> {
  const next = new Set<string>();
  for (const id of previous) {
    if (expandableRowIds.has(id)) {
      next.add(id);
    }
  }
  if (expanded) {
    next.add(rowId);
  } else {
    next.delete(rowId);
  }
  return next;
}

export function createSiblingFlattener<T>({
  expandedRowIds,
  getChildren,
  getRowId,
}: {
  getRowId: (item: T) => string;
  getChildren?: (item: T) => readonly T[] | undefined;
  expandedRowIds?: ExpandedRowLookup;
}): (items: readonly T[]) => GridRenderRow<T>[] {
  const visited = new Set<string>();
  return (items: readonly T[]) =>
    flattenRenderRows({
      expandedRowIds,
      getChildren,
      getRowId,
      items,
      visited,
    });
}

const EMPTY_ROW_IDS: ReadonlySet<string> = new Set<string>();

function appendTreeRows<T>({
  expandedRowIds,
  getChildren,
  getRowId,
  items,
  level,
  rows,
  visited,
}: {
  items: readonly T[];
  getRowId: (item: T) => string;
  getChildren: (item: T) => readonly T[] | undefined;
  expandedRowIds: ExpandedRowLookup;
  level: number;
  rows: GridRenderRow<T>[];
  visited: Set<string>;
}): void {
  const siblings: { item: T; rowId: string }[] = [];
  for (const item of items) {
    const rowId = getRowId(item);
    if (visited.has(rowId)) {
      continue;
    }
    visited.add(rowId);
    siblings.push({ item, rowId });
  }
  const setSize = siblings.length;
  for (const [index, { item, rowId }] of siblings.entries()) {
    const children = getChildren(item) ?? [];
    const hasChildren = children.length > 0;
    const isExpanded = hasChildren && expandedRowIds.has(rowId);
    rows.push({
      item,
      rowId,
      tree: { hasChildren, isExpanded, level, posInSet: index + 1, setSize },
    });
    if (isExpanded) {
      appendTreeRows({
        expandedRowIds,
        getChildren,
        getRowId,
        items: children,
        level: level + 1,
        rows,
        visited,
      });
    }
  }
}

function appendExpandableRowIds<T>({
  expandable,
  getChildren,
  getRowId,
  items,
  visited,
}: {
  items: readonly T[];
  getRowId: (item: T) => string;
  getChildren: (item: T) => readonly T[] | undefined;
  expandable: Set<string>;
  visited: Set<string>;
}): void {
  for (const item of items) {
    const rowId = getRowId(item);
    if (visited.has(rowId)) {
      continue;
    }
    visited.add(rowId);
    const children = getChildren(item) ?? [];
    if (children.length === 0) {
      continue;
    }
    expandable.add(rowId);
    appendExpandableRowIds({
      expandable,
      getChildren,
      getRowId,
      items: children,
      visited,
    });
  }
}

export type ExpandedRowLookup = {
  has: (rowId: string) => boolean;
};
