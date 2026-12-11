"use client";



















import type { GridTableV2Group } from "@closedloop-ai/design-system/lib/grid-table-v2-types";
import type { GridColumnTracks } from "@closedloop-ai/design-system/lib/grid-table-aria";
import {
  createContext,
  type FocusEvent,
  Fragment,
  isValidElement,
  type KeyboardEvent,
  type ReactNode,
  useContext,
} from "react";
import {
  buildAfterRowCellKey,
  buildCellKey,
  buildSubgroupKey,
  LEAD_CELL_COLUMN_KEY,
} from "./grid-table-v2-rows";







export type GridCellNavigationProps = {
  "data-grid-cell": "";
  onFocus: (event: FocusEvent<HTMLDivElement>) => void;
  tabIndex: number;
};


export type GridTableAfterRowCellProps = GridCellNavigationProps & {
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
};

export type GridTableAfterRowContextValue = {

  rowId: string;







  ariaRowIndex?: number;

  isNarrowList: boolean;
  /**
   * Present when the owning grid pins its identity column: the pinned cells'
   * offset behind a pinned utility track, so a wide after-row's label stays
   * at the left edge with them (ISS-14493 IL-29).
   */
  pinnedLead?: { identityLeft?: string; utilityPinned: boolean };

  gridTemplateColumns: string;

  columnTracks: GridColumnTracks;
  getCellProps: (columnKey: string) => GridTableAfterRowCellProps;
};

const GridTableAfterRowContext =
  createContext<GridTableAfterRowContextValue | null>(null);

export const GridTableAfterRowProvider = GridTableAfterRowContext.Provider;

export function useGridTableAfterRow(): GridTableAfterRowContextValue | null {
  return useContext(GridTableAfterRowContext);
}










const AFTER_ROW_ID_PREFIX = "__grid-after__";


export const AFTER_ROWS_ROW_ID = `${AFTER_ROW_ID_PREFIX}rows`;

export function buildAfterGroupRowId(groupKey: string): string {
  return `${AFTER_ROW_ID_PREFIX}group:${groupKey}`;
}

export function buildAfterItemRowId(itemRowId: string): string {
  return `${AFTER_ROW_ID_PREFIX}item:${itemRowId}`;
}






export function buildAfterRowCellKeys(rowId: string): string[] {
  return [buildAfterRowCellKey(rowId, LEAD_CELL_COLUMN_KEY)];
}







export function buildFirstCellKey(
  firstItemRowId: string | undefined,
  firstColumnKey: string,
  firstAfterRowId: string | undefined
): string | null {
  if (firstItemRowId !== undefined) {
    return buildCellKey(firstItemRowId, firstColumnKey);
  }
  if (firstAfterRowId !== undefined) {
    return buildAfterRowCellKey(firstAfterRowId, LEAD_CELL_COLUMN_KEY);
  }
  return null;
}

export type ResolvedAfterRows = {

  groupNodes: Map<string, ReactNode>;

  itemNodes: Map<string, ReactNode>;

  rowsNode: ReactNode;






  ids: string[];
};













export function resolveAfterRows<T>({
  collapsedGroups,
  getRowId,
  groups,
  renderAfterGroup,
  renderAfterSubgroup,
  renderAfterItem,
  renderAfterRows,
  renderedItems,
}: {
  collapsedGroups: ReadonlySet<string>;
  getRowId: (item: T) => string;
  groups?: readonly GridTableV2Group<T>[];
  renderAfterGroup?: (group: GridTableV2Group<T>) => ReactNode;
  renderAfterSubgroup?: (
    subgroup: GridTableV2Group<T>,
    group: GridTableV2Group<T>
  ) => ReactNode;
  renderAfterItem?: (item: T) => ReactNode;
  renderAfterRows?: ReactNode;
  renderedItems: readonly T[];
}): ResolvedAfterRows {
  const groupNodes = new Map<string, ReactNode>();
  const itemNodes = new Map<string, ReactNode>();
  const ids: string[] = [];
  if (groups && renderAfterGroup) {
    for (const group of groups) {
      if (collapsedGroups.has(group.key)) {
        continue;
      }
      const node = renderAfterGroup(group);
      if (isPaintedNode(node)) {
        groupNodes.set(group.key, node);
        ids.push(buildAfterGroupRowId(group.key));
      }
    }
  }
  if (groups && renderAfterSubgroup) {
    for (const group of groups) {
      if (collapsedGroups.has(group.key)) {
        continue;
      }
      for (const subgroup of group.subgroups ?? []) {
        const key = buildSubgroupKey(group.key, subgroup.key);
        if (collapsedGroups.has(key)) {
          continue;
        }
        const node = renderAfterSubgroup(subgroup, group);
        if (isPaintedNode(node)) {
          groupNodes.set(key, node);
          ids.push(buildAfterGroupRowId(key));
        }
      }
    }
  }
  const rowsNode = groups || !isPaintedNode(renderAfterRows) ? null : renderAfterRows;
  if (rowsNode !== null) {
    ids.push(AFTER_ROWS_ROW_ID);
  }
  if (renderAfterItem) {
    for (const item of renderedItems) {
      const node = renderAfterItem(item);
      if (isPaintedNode(node)) {
        itemNodes.set(getRowId(item), node);
        ids.push(buildAfterItemRowId(getRowId(item)));
      }
    }
  }
  return { groupNodes, ids, itemNodes, rowsNode };
}















function isPaintedNode(node: ReactNode): boolean {
  if (node === null || node === undefined || typeof node === "boolean") {
    return false;
  }
  if (typeof node === "string") {
    return node.length > 0;
  }
  if (Array.isArray(node)) {
    return node.some((child: ReactNode) => isPaintedNode(child));
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return node.type === Fragment ? isPaintedNode(node.props.children) : true;
  }
  return true;
}
