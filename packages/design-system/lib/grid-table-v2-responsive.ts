import { ROW_ACTIONS_COLUMN_ID } from "@closedloop-ai/design-system/components/ui/grid-table";
import {
  fitGridTemplateToWholeColumns,
  parseGridTrackMinWidthsPx,
  splitGridTracks,
} from "@closedloop-ai/design-system/lib/column-fold";
import {
  CARD_FALLBACK_BREAKPOINT,
  MIN_COLUMN_WIDTH_PX,
} from "@closedloop-ai/design-system/lib/column-order";
import { resolveGridColumnTracks } from "@closedloop-ai/design-system/lib/grid-table-aria";
import {
  PINNED_LEAD_UTILITY_TRACK_WIDTH,
  resolveLeadingUtilityPinOffset,
} from "@closedloop-ai/design-system/lib/grid-table-pin";
import type {
  GridTableV2Group,
  GridTableV2Mode,
} from "@closedloop-ai/design-system/lib/grid-table-v2-types";


export const GRID_TABLE_V2_NARROW_TEMPLATE = "minmax(0, 1fr)";

export const GRID_TABLE_V2_NARROW_VIEWPORT_MAX_WIDTH =
  CARD_FALLBACK_BREAKPOINT - 1;

export const GRID_TABLE_V2_NARROW_VIEWPORT_QUERY = `(max-width: ${GRID_TABLE_V2_NARROW_VIEWPORT_MAX_WIDTH}px)`;







export function isGridTableV2NarrowMode(
  mode: GridTableV2Mode,
  isNarrowViewport: boolean,
  dataColumnCount: number
): boolean {
  return (
    dataColumnCount === 0 &&
    (mode === "compact" || (mode === "auto" && isNarrowViewport))
  );
}






export function resolveGridTableV2Layout<TColumn extends { id: string }>({
  bodyHasLeadingUtility,
  bodyUtilityInWide = true,
  columns,
  containerWidth,
  foldFitWidth,
  gridTemplateColumns,
  hasTrailingTrack,
  headerHasLeadingUtility,
  isContainerMeasured,
  isNarrowViewport,
  mode,
  pinLeadColumn,
  snapFoldToColumns,
}: {
  bodyHasLeadingUtility: boolean;
  bodyUtilityInWide?: boolean;
  columns: readonly TColumn[];
  containerWidth: number;
  foldFitWidth: number;
  gridTemplateColumns: string;
  hasTrailingTrack: boolean;
  headerHasLeadingUtility: boolean;
  isContainerMeasured: boolean;
  isNarrowViewport: boolean;
  mode: GridTableV2Mode;
  pinLeadColumn: boolean;
  snapFoldToColumns: boolean;
}) {
  const dataColumnCount = gridTableV2NarrowDataColumnCount(columns);
  const isNarrow = isGridTableV2NarrowMode(mode, isNarrowViewport, dataColumnCount);
  const renderedColumns = isNarrow ? [] : columns;
  const paintsBodyUtility =
    bodyHasLeadingUtility && (isNarrow || bodyUtilityInWide);
  const paintsHeaderUtility = !isNarrow && headerHasLeadingUtility;


  const hasLeadingUtilityTrack =
    !isNarrow && (paintsBodyUtility || headerHasLeadingUtility);
  const rendersTrailingTrack = !isNarrow && hasTrailingTrack;




  const tracks = resolveGridColumnTracks({
    dataColumnCount: renderedColumns.length,
    hasLeadingUtility: hasLeadingUtilityTrack,
    hasTrailingTrack: rendersTrailingTrack,
  });
  let renderedGridTemplateColumns = hasLeadingUtilityTrack
    ? `${PINNED_LEAD_UTILITY_TRACK_WIDTH} ${GRID_TABLE_V2_NARROW_TEMPLATE}`
    : GRID_TABLE_V2_NARROW_TEMPLATE;
  if (!isNarrow) {


    renderedGridTemplateColumns =
      snapFoldToColumns && isContainerMeasured
        ? fitGridTemplateToWholeColumns(
            gridTemplateColumns,
            foldFitWidth,
            hasLeadingUtilityTrack ? 1 : 0
          )
        : gridTemplateColumns;
  }
  const pinsLeadColumn = !isNarrow && pinLeadColumn;
  const utilityColumnPinned = pinsLeadColumn && paintsBodyUtility;
  const uncappedGridTemplateColumns = renderedGridTemplateColumns;
  if (
    pinsLeadColumn &&
    isNarrowViewport &&
    isContainerMeasured &&
    dataColumnCount > 0
  ) {
    renderedGridTemplateColumns = capPinnedIdentityTrack(
      renderedGridTemplateColumns,
      containerWidth,
      hasLeadingUtilityTrack ? 1 : 0,
      dataColumnCount
    );
  }
  return {
    hasCappedIdentityTrack:
      renderedGridTemplateColumns !== uncappedGridTemplateColumns,
    hasLeadingUtilityTrack,
    isNarrow,
    paintsBodyUtility,
    paintsHeaderUtility,


    pinnedIdentityLeft: utilityColumnPinned
      ? resolveLeadingUtilityPinOffset(renderedGridTemplateColumns)
      : undefined,
    pinsLeadColumn,
    renderedColumns,
    renderedGridTemplateColumns,
    rendersTrailingTrack,
    tracks,
    utilityColumnPinned,
  } as const;
}






export function hasSelectedGridTableV2Row<T>({
  getChildren,
  getRowId,
  groups,
  isRowSelected,
  items,
}: {
  getChildren?: (item: T) => readonly T[] | undefined;
  getRowId: (item: T) => string;
  groups?: readonly GridTableV2Group<T>[];
  isRowSelected?: (item: T) => boolean;
  items: readonly T[];
}): boolean {
  if (!isRowSelected) {
    return false;
  }
  const pending = groups ? collectGroupItems(groups) : [...items];
  const visited = new Set<string>();
  while (pending.length > 0) {
    const item = pending.pop();
    if (item === undefined) {
      continue;
    }
    const rowId = getRowId(item);
    if (visited.has(rowId)) {
      continue;
    }
    visited.add(rowId);
    if (isRowSelected(item)) {
      return true;
    }
    const children = getChildren?.(item);
    if (children) {
      pending.push(...children);
    }
  }
  return false;
}


export function findGridTableV2Row<T>({
  getChildren,
  getRowId,
  groups,
  items,
  rowId,
}: {
  getChildren?: (item: T) => readonly T[] | undefined;
  getRowId: (item: T) => string;
  groups?: readonly GridTableV2Group<T>[];
  items: readonly T[];
  rowId: string;
}): T | undefined {
  const pending = groups ? collectGroupItems(groups) : [...items];
  const visited = new Set<string>();
  while (pending.length > 0) {
    const item = pending.pop();
    if (item === undefined) {
      continue;
    }
    const itemId = getRowId(item);
    if (visited.has(itemId)) {
      continue;
    }
    visited.add(itemId);
    if (itemId === rowId) {
      return item;
    }
    const children = getChildren?.(item);
    if (children) {
      pending.push(...children);
    }
  }
  return undefined;
}

function collectGroupItems<T>(groups: readonly GridTableV2Group<T>[]): T[] {
  const result: T[] = [];
  const pending = [...groups];
  while (pending.length > 0) {
    const group = pending.pop();
    if (group === undefined) {
      continue;
    }
    result.push(...group.items);
    if (group.subgroups) {
      pending.push(...group.subgroups);
    }
  }
  return result;
}


export function gridTableV2NarrowDataColumnCount(
  columns: readonly { id: string }[]
): number {
  // The shared row actions column is not data: the narrow row never hides it
  // as a column it could not show (ISS-14200).
  return columns.filter((column) => column.id !== ROW_ACTIONS_COLUMN_ID).length;
}

// The 844px Issues layout leaves a readable 112px strip beside pinned Name.
const PINNED_IDENTITY_DATA_WINDOW_PX = 112;
const CALCULATED_FLEXIBLE_TRACK = /^minmax\((calc\(.+\)),\s*1fr\)$/;

/** ISS-14493 IL-20: make room for data without writing the saved Name width. */
function capPinnedIdentityTrack(
  template: string,
  containerWidth: number,
  identityIndex: number,
  dataColumnCount: number
): string {
  const tracks = splitGridTracks(template);
  const identityTrack = tracks[identityIndex];
  const utilityWidth =
    identityIndex > 0 ? parseGridTrackMinWidthsPx(tracks[0] ?? "")?.[0] : 0;
  const dataWidths = parseGridTrackMinWidthsPx(
    tracks.slice(identityIndex + 1, identityIndex + 1 + dataColumnCount).join(" ")
  );
  if (!identityTrack || utilityWidth === undefined || !dataWidths) {
    return template;
  }
  const available = Math.floor(containerWidth - utilityWidth);
  const reserve = Math.min(
    dataWidths.reduce((sum, width) => sum + width, 0),
    PINNED_IDENTITY_DATA_WINDOW_PX,
    available - MIN_COLUMN_WIDTH_PX
  );
  const limit = available - reserve;
  const identityWidth = parseGridTrackMinWidthsPx(identityTrack)?.[0];
  if (reserve <= 0 || (identityWidth !== undefined && identityWidth <= limit)) {
    return template;
  }
  const capped =
    identityWidth === undefined
      ? capCalculatedIdentityTrack(identityTrack, limit)
      : `${limit}px`;
  if (capped === undefined) {
    return template;
  }
  tracks[identityIndex] = capped;
  return tracks.join(" ");
}

/** Preserve hierarchy sizing when the browser must resolve the track's minimum. */
function capCalculatedIdentityTrack(
  track: string,
  limit: number
): string | undefined {
  const flexibleMinimum = track.match(CALCULATED_FLEXIBLE_TRACK)?.[1];
  if (flexibleMinimum) {
    return `minmax(min(${flexibleMinimum}, ${limit}px), ${limit}px)`;
  }
  return track.startsWith("calc(") ? `min(${track}, ${limit}px)` : undefined;
}
