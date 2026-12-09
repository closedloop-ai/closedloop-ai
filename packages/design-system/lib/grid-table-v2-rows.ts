
import {
  createSiblingFlattener,
  type ExpandedRowLookup,
  type GridRenderRow,
} from "@closedloop-ai/design-system/lib/grid-table-v2-tree";
import type { GridTableV2Group } from "@closedloop-ai/design-system/lib/grid-table-v2-types";

const CELL_KEY_SEPARATOR = "::";
const GROUP_KEY_SEPARATOR = "/";
export const LEAD_CELL_COLUMN_KEY = "__lead__";
export const UTILITY_CELL_COLUMN_KEY = "__utility__";
export const LEADING_COLUMN_DATA_ID = "__leading__";

export function buildCellKey(rowId: string, columnKey: string): string {
  return buildDomainCellKey(DATA_ROW_KEY_DOMAIN, rowId, columnKey);
}

export function buildAfterRowCellKey(
  rowId: string,
  columnKey: string
): string {
  return buildDomainCellKey(AFTER_ROW_KEY_DOMAIN, rowId, columnKey);
}

export function buildChromeCellKey(
  rowId: string,
  columnKey: string
): string {
  return buildDomainCellKey(CHROME_ROW_KEY_DOMAIN, rowId, columnKey);
}

export function buildSubgroupKey(
  groupKey: string,
  subgroupKey: string
): string {
  return `${groupKey}${GROUP_KEY_SEPARATOR}${subgroupKey}`;
}

export function collectRenderedGroupItems<T>(
  groups: readonly GridTableV2Group<T>[],
  collapsedGroups: ReadonlySet<string>,
  expandSiblings?: (items: readonly T[]) => readonly T[]
): T[] {
  return collectRenderedGroupValues(
    groups,
    collapsedGroups,
    expandSiblings ?? identitySiblings
  );
}

export function collectRenderedCellKeys<T>({
  dataColumnIds,
  getRowId,
  hasLeadingUtility,
  renderedItems,
}: {
  dataColumnIds: readonly string[];
  getRowId: (item: T) => string;
  hasLeadingUtility: boolean;
  renderedItems: readonly T[];
}): string[] {
  return renderedItems.flatMap((item) => {
    const rowId = getRowId(item);
    const rowKeys = [
      buildCellKey(rowId, LEAD_CELL_COLUMN_KEY),
      ...dataColumnIds.map((columnId) => buildCellKey(rowId, columnId)),
    ];
    if (hasLeadingUtility) {
      rowKeys.unshift(buildCellKey(rowId, UTILITY_CELL_COLUMN_KEY));
    }
    return rowKeys;
  });
}

const DATA_ROW_KEY_DOMAIN = "data";
const AFTER_ROW_KEY_DOMAIN = "after";
const CHROME_ROW_KEY_DOMAIN = "chrome";

function buildDomainCellKey(
  domain: string,
  rowId: string,
  columnKey: string
): string {
  return `${domain}${CELL_KEY_SEPARATOR}${rowId}${CELL_KEY_SEPARATOR}${columnKey}`;
}

function identitySiblings<T>(items: readonly T[]): readonly T[] {
  return items;
}

export function resolveGroupCount<T>(
  group: GridTableV2Group<T>,
  showGroupCounts: boolean
): number | undefined {
  if (!showGroupCounts) {
    return undefined;
  }
  if (group.count !== undefined) {
    return group.count ?? undefined;
  }
  return group.items.length;
}

export function collectCollapsedGroupKeys<T>(
  groups: readonly GridTableV2Group<T>[] | undefined,
  isCollapsed: (groupKey: string) => boolean
): Set<string> {
  const collapsed = new Set<string>();
  for (const group of groups ?? []) {
    if (isCollapsed(group.key)) {
      collapsed.add(group.key);
    }
    for (const subgroup of group.subgroups ?? []) {
      const subgroupKey = buildSubgroupKey(group.key, subgroup.key);
      if (isCollapsed(subgroupKey)) {
        collapsed.add(subgroupKey);
      }
    }
  }
  return collapsed;
}

export function collectRenderedGroupRows<T>({
  collapsedGroups,
  expandedRowIds,
  getChildren,
  getRowId,
  groups,
}: {
  collapsedGroups: ReadonlySet<string>;
  expandedRowIds?: ExpandedRowLookup;
  getChildren?: (item: T) => readonly T[] | undefined;
  getRowId: (item: T) => string;
  groups: readonly GridTableV2Group<T>[];
}): GridRenderRow<T>[] {
  return collectRenderedGroupValues(
    groups,
    collapsedGroups,
    createSiblingFlattener({ expandedRowIds, getChildren, getRowId })
  );
}

function collectRenderedGroupValues<T, Value>(
  groups: readonly GridTableV2Group<T>[],
  collapsedGroups: ReadonlySet<string>,
  expandSiblings: (items: readonly T[]) => readonly Value[]
): Value[] {
  const rendered: Value[] = [];
  for (const group of groups) {
    if (collapsedGroups.has(group.key)) {
      continue;
    }
    if (group.subgroups) {
      for (const subgroup of group.subgroups) {
        if (!collapsedGroups.has(buildSubgroupKey(group.key, subgroup.key))) {
          rendered.push(...expandSiblings(subgroup.items));
        }
      }
    } else {
      rendered.push(...expandSiblings(group.items));
    }
  }
  return rendered;
}

export function nextCollapsedGroupKeys(
  current: ReadonlySet<string>,
  key: string
): { collapsed: boolean; keys: Set<string> } {
  const keys = new Set(current);
  const collapsed = !keys.has(key);
  if (collapsed) {
    keys.add(key);
  } else {
    keys.delete(key);
  }
  return { collapsed, keys };
}
