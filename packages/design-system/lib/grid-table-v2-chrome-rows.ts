
import type { KeyboardEvent } from "react";
import type { GridCellNavigationProps } from "./grid-table-v2-after-row";
import {
  buildSubgroupKey,
  LEAD_CELL_COLUMN_KEY,
  UTILITY_CELL_COLUMN_KEY,
} from "./grid-table-v2-rows";
import type { GridTableV2Group } from "./grid-table-v2-types";

export type GridChromeCellProps = GridCellNavigationProps & {
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
};

export const NAVIGABLE_CHROME_CELL_CLASS =
  "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

export type GridChromeRowProps = {
  "data-grid-row": "";
  "data-grid-row-id": string;
};

export function buildChromeRowProps(rowId: string): GridChromeRowProps {
  return { "data-grid-row": "", "data-grid-row-id": rowId };
}

const CHROME_ROW_ID_PREFIX = "__grid-chrome__";

export const HEADER_ROW_ID = `${CHROME_ROW_ID_PREFIX}header`;

export function isGridChromeRowId(rowId: string): boolean {
  return rowId.startsWith(CHROME_ROW_ID_PREFIX);
}

export function buildGroupHeaderRowId(bandKey: string): string {
  return `${CHROME_ROW_ID_PREFIX}group:${bandKey}`;
}

export const GROUP_HEADER_COLUMN_KEY = "__group__";

export const TRAILING_HEADER_COLUMN_KEY = "__trailing__";

export function buildHeaderCellColumnKeys(
  dataColumnIds: readonly string[],
  hasLeadingUtilityCell: boolean,
  hasTrailingHeaderCell = false
): string[] {
  const columnKeys = [LEAD_CELL_COLUMN_KEY, ...dataColumnIds];
  if (hasLeadingUtilityCell) {
    columnKeys.unshift(UTILITY_CELL_COLUMN_KEY);
  }
  if (hasTrailingHeaderCell) {
    columnKeys.push(TRAILING_HEADER_COLUMN_KEY);
  }
  return columnKeys;
}

export function collectGroupHeaderRowIds<T>(
  groups: readonly GridTableV2Group<T>[],
  collapsedGroups: ReadonlySet<string>
): string[] {
  const ids: string[] = [];
  for (const group of groups) {
    ids.push(buildGroupHeaderRowId(group.key));
    if (collapsedGroups.has(group.key) || !group.subgroups) {
      continue;
    }
    for (const subgroup of group.subgroups) {
      ids.push(buildGroupHeaderRowId(buildSubgroupKey(group.key, subgroup.key)));
    }
  }
  return ids;
}
