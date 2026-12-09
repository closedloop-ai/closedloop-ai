"use client";

import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import { GROUPED_ROW_LEAD_PADDING_CLASS } from "@repo/design-system/components/ui/grid-table-v2-grouped-rows";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import {
  FIRST_COLUMN_INDEX,
  type GridColumnTracks,
} from "@repo/design-system/lib/grid-table-aria";
import { GRID_NAV_CELL_ROLE } from "@repo/design-system/lib/grid-table-navigation";
import { useGridTableAfterRow } from "@repo/design-system/lib/grid-table-v2-after-row";
import { LEAD_CELL_COLUMN_KEY } from "@repo/design-system/lib/grid-table-v2-rows";
import { type CSSProperties, createContext, useContext } from "react";
import "./paged-list-loading.css";

export function PagedListLoading({
  columnIds: columnIdsProp,
  columnTracks,
  grouped = false,
  gridTemplateColumns,
  label,
  navigable = true,
}: {
  columnIds?: readonly string[];
  columnTracks?: GridColumnTracks;
  grouped?: boolean;
  gridTemplateColumns?: string;

  label?: string;

  navigable?: boolean;
}) {
  const grid = useGridTableAfterRow();
  const compactCard = useContext(PagedListLoadingCompactContext);
  // ISS-14493 IL-2: outside a grid, the list that owns the loading state
  // supplies its tracks, columns and one-column state. A compact card body
  // inside that list is nearer and wins, so its loading rows stay one column.
  const listLayout = useContext(PagedListLoadingLayoutContext);
  const narrow =
    grid?.isNarrowList ?? (compactCard || listLayout?.narrow === true);
  const columnIds =
    columnIdsProp ?? listLayout?.columnIds ?? DEFAULT_COLUMN_IDS;
  const visibleColumnIds = narrow ? columnIds.slice(0, 1) : columnIds;
  const template = narrow
    ? "minmax(0, 1fr)"
    : (grid?.gridTemplateColumns ??
      gridTemplateColumns ??
      listLayout?.gridTemplateColumns ??
      `repeat(${visibleColumnIds.length}, minmax(0, 1fr))`);
  const tracks = grid?.columnTracks ?? columnTracks ?? listLayout?.columnTracks;
  const leadInset = loadingLeadInset(
    grouped,
    narrow,
    tracks?.hasLeadingUtility
  );
  let ariaColumnIndex: number | undefined;
  if (grid) {
    ariaColumnIndex = grid.isNarrowList
      ? FIRST_COLUMN_INDEX
      : grid.columnTracks.leadColumnIndex;
  }
  const navigation =
    grid && navigable ? grid.getCellProps(LEAD_CELL_COLUMN_KEY) : undefined;
  const rowSemantics = grid
    ? {
        "aria-rowindex": grid.ariaRowIndex,
        "data-grid-row": navigation ? "" : undefined,
        "data-grid-row-id": navigation ? grid.rowId : undefined,
        role: "row" as const,
      }
    : {};
  const cellSemantics = grid
    ? {
        "aria-colindex": ariaColumnIndex,
        role: GRID_NAV_CELL_ROLE,
        ...navigation,
      }
    : {};
  const rows = (
    <div aria-hidden="true" className="w-full" data-paged-list-loading-rows="">
      {LOADING_ROW_IDS.map((rowId) => (
        <div
          className="grid h-11 items-center border-b"
          data-paged-list-loading-row=""
          key={rowId}
          style={{ gridTemplateColumns: template } satisfies CSSProperties}
        >
          {visibleColumnIds.map((columnId, index) => (
            <div
              className={index === 0 ? leadInset : DATA_CELL_INSET}
              key={columnId}
              style={{
                gridColumnStart: loadingGridColumnStart(index, narrow, tracks),
              }}
            >
              <Skeleton
                aria-hidden="true"
                className={
                  index === 0
                    ? "paged-list-shimmer h-3 w-3/4"
                    : "paged-list-shimmer h-3 w-1/2"
                }
              />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
  return (
    <div aria-busy="true" className="w-full" {...rowSemantics}>
      <div className={`w-full ${CHIP_FOCUS_RING_CLASS}`} {...cellSemantics}>
        {}
        {label === undefined ? null : (
          <span className="sr-only" role="status">
            {label}
          </span>
        )}
        {rows}
      </div>
    </div>
  );
}

const DATA_CELL_INSET = "px-3";
const LOADING_ROW_IDS = ["row-a", "row-b", "row-c", "row-d", "row-e", "row-f"];
const DEFAULT_COLUMN_IDS = ["lead", "detail", "actions"];
const PagedListLoadingCompactContext = createContext(false);

function loadingLeadInset(
  grouped: boolean,
  narrow: boolean,
  hasLeadingUtility?: boolean
) {
  if (grouped) {
    return GROUPED_ROW_LEAD_PADDING_CLASS;
  }
  return !narrow && hasLeadingUtility ? "pl-3" : "pl-4";
}

export const PagedListLoadingCompactProvider =
  PagedListLoadingCompactContext.Provider;

/** The layout of the list a loading state stands in for, outside its grid. */
type PagedListLoadingLayout = {
  columnIds: readonly string[];
  columnTracks?: GridColumnTracks;
  gridTemplateColumns: string;
  narrow: boolean;
};

const PagedListLoadingLayoutContext =
  createContext<PagedListLoadingLayout | null>(null);

/** Shape a list's first-load skeleton like the grid it replaces (IL-2). */
export const PagedListLoadingLayoutProvider =
  PagedListLoadingLayoutContext.Provider;

function loadingGridColumnStart(
  index: number,
  narrow: boolean,
  tracks: GridColumnTracks | undefined
): number | undefined {
  if (narrow) {
    return 1;
  }
  if (!tracks) {
    return undefined;
  }
  return index === 0
    ? tracks.leadColumnIndex
    : tracks.dataColumnIndex(index - 1);
}
