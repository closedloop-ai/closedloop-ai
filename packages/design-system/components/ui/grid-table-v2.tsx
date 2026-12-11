// biome-ignore-all lint/a11y/noNoninteractiveElementInteractions: Preserve the approved Generic Artifact prototype interaction contract in this v2 component.
// biome-ignore-all lint/a11y/noNoninteractiveTabindex: Preserve the approved Generic Artifact prototype keyboard behavior in this v2 component.
// biome-ignore-all lint/a11y/noStaticElementInteractions: Preserve the approved Generic Artifact prototype interaction contract in this v2 component.
// biome-ignore-all lint/a11y/useKeyWithClickEvents: Keyboard navigation is handled by the prototype's cell-level handlers.
// biome-ignore-all lint/complexity/noExcessiveCognitiveComplexity: Preserve the approved Generic Artifact prototype behavior in this v2 component.
// biome-ignore-all lint/style/noNestedTernary: Preserve the approved Generic Artifact prototype render branches in this v2 component.
"use client";

import { useContainerWidth } from "@closedloop-ai/design-system/hooks/use-container-width";
import { useMediaQuery } from "@closedloop-ai/design-system/hooks/use-media-query";
import { useGridCellTabStops } from "@closedloop-ai/design-system/hooks/use-grid-cell-tab-stops";
import { useGridTableV2RowPress } from "@closedloop-ai/design-system/hooks/use-grid-table-v2-row-press";
import { useGridTableV2LeadCollapse } from "@closedloop-ai/design-system/hooks/use-grid-table-v2-lead-collapse";
import { useSettledValue } from "@closedloop-ai/design-system/hooks/use-settled-value";
import { resolveGridTableV2ColumnControls } from "@closedloop-ai/design-system/lib/grid-table-v2-column-controls";
import { GRID_TABLE_V2_NARROW_LEADING_LABEL } from "@closedloop-ai/design-system/lib/grid-table-v2-constants";
import { canCollapseGridLead } from "@closedloop-ai/design-system/lib/grid-table-v2-lead-collapse";
import {
  type GridSelectionHandlers,
  handleGridCellKeyDown,
} from "@closedloop-ai/design-system/lib/grid-cell-keyboard";
import {
  AFTER_ROWS_ROW_ID,
  buildAfterGroupRowId,
  buildAfterItemRowId,
  buildAfterRowCellKeys,
  buildFirstCellKey,
  type GridCellNavigationProps,
  GridTableAfterRowProvider,
  resolveAfterRows,
} from "@closedloop-ai/design-system/lib/grid-table-v2-after-row";
import {
  buildAfterRowCellKey,
  buildChromeCellKey,
  collectCollapsedGroupKeys,
  collectRenderedCellKeys,
  collectRenderedGroupRows,
  LEAD_CELL_COLUMN_KEY,
  nextCollapsedGroupKeys,
  UTILITY_CELL_COLUMN_KEY,
} from "@closedloop-ai/design-system/lib/grid-table-v2-rows";
import {
  buildGroupHeaderRowId,
  buildHeaderCellColumnKeys,
  collectGroupHeaderRowIds,
  type GridChromeCellProps,
  GROUP_HEADER_COLUMN_KEY,
  HEADER_ROW_ID,
  TRAILING_HEADER_COLUMN_KEY,
} from "@closedloop-ai/design-system/lib/grid-table-v2-chrome-rows";
import {
  createGroupDropHandlers,
  GRID_ROW_DRAG_HANDLE_SELECTOR,
  GRID_ROW_DRAG_TYPE,
  startGridRowDrag,
} from "@closedloop-ai/design-system/lib/grid-table-v2-group-drop";
import {
  ROW_DRAG_ANCHOR_MODIFIERS,
  ROW_DRAG_EXTEND_MODIFIERS,
} from "@closedloop-ai/design-system/lib/grid-table-v2-row-drag";
import type { GridSelectionModifiers } from "@closedloop-ai/design-system/lib/grid-table-v2-selection";
import {
  GRID_TABLE_V2_NARROW_VIEWPORT_QUERY,
  hasSelectedGridTableV2Row,
  resolveGridTableV2Layout,
} from "@closedloop-ai/design-system/lib/grid-table-v2-responsive";
import { useAltKeyHeld } from "@closedloop-ai/design-system/hooks/use-alt-key-held";
import { useGridRowRangeDrag } from "@closedloop-ai/design-system/hooks/use-grid-row-range-drag";
import { useGridRenderedItemsChange } from "@closedloop-ai/design-system/hooks/use-grid-rendered-items-change";
import { useGridRowWindow } from "@closedloop-ai/design-system/hooks/use-grid-row-window";
import { useGridWindowedRowNavigation } from "@closedloop-ai/design-system/hooks/use-grid-windowed-row-navigation";
import {
  collectPaintedRows,
  resolveGridRowPaintPlan,
} from "@closedloop-ai/design-system/lib/grid-row-window";
import { isInteractiveRowClickTarget } from "@closedloop-ai/design-system/lib/grid-table-navigation";
import {
  createSiblingFlattener,
  type ExpandedRowLookup,
  type GridRenderRow,
  gridRootItems,
  nextExpandedRowIds,
} from "@closedloop-ai/design-system/lib/grid-table-v2-tree";
import { createGridRowExpansionCommands } from "@closedloop-ai/design-system/lib/grid-table-v2-expansion-commands";
import type { GridTableV2Props } from "@closedloop-ai/design-system/lib/grid-table-v2-types";
import {
  type DragEvent,
  type FocusEvent,
  Fragment,
  type KeyboardEvent,
  type ReactNode,
  useRef,
  useState,
} from "react";
import {
  buildRowDropProps,
  DragPreviewHost,
  type DragPreviewController,
  showRowDragPreview,
  useRowDropIndicator,
} from "./grid-table-v2-drag-feedback";
import { GridTableV2Cell } from "./grid-table-v2-cell";
import { GridTableV2Frame } from "./grid-table-v2-frame";
import { resolveGridRowGestures } from "@closedloop-ai/design-system/lib/grid-table-v2-row-gesture";
import { renderGridTableV2FlatRows } from "./grid-table-v2-flat-rows";
import { renderGridTableV2GroupedRows } from "./grid-table-v2-grouped-rows";
import { renderGridTableV2Row } from "./grid-table-v2-row";
import {
  createGridTableV2CardRenderer,
  GridTableV2CardList,
  isGridTableV2CardMode,
} from "./grid-table-v2-card-list";
import { TableGridHeaderV2 } from "./table-grid-header-v2";
import { GRID_NAV_TABLE_ROLE } from "./grid-table-v2-cell";

export { GridEmptyValue, isEmptyCellValue } from "./grid-table-card";
export {
  buildGridTableV2CardFields,
  GridTableV2Card,
  type GridTableV2CardField,
} from "./grid-table-v2-card";
export { GridTableV2Cell } from "./grid-table-v2-cell";
export {
  GRID_TABLE_V2_ADD_FIELD_TRACK,
  GRID_TABLE_V2_FAVORITE_TRACK,
  GRID_TABLE_V2_NARROW_LEADING_LABEL,
} from "@closedloop-ai/design-system/lib/grid-table-v2-constants";
export type {
  GridTableV2Column,
  GridTableV2Group,
  GridTableV2Mode,
} from "@closedloop-ai/design-system/lib/grid-table-v2-types";

export function GridTableV2<T>({
  staticTableSemantics = false,
  items,
  getRowId,
  columns,
  gridTemplateColumns,
  leadingLabel,
  leadingTooltip,
  leadingColumnWidth,
  onLeadingColumnWidthChange,
  renderLead,
  compactTreeLead = false,
  cardRender,
  getCardSelectionLabel,
  renderLeadingUtility,
  renderRowContextMenu,
  renderLeadingUtilityInWide = true,
  leadingUtilityHeader,
  leadingUtilityLabel = DEFAULT_LEADING_UTILITY_LABEL,
  isRowSelected,
  onRowClick,
  onRowKeyboardNavigate,
  onRowSelectionToggle,
  onSelectAllRows,
  onRenderedItemsChange,
  renderCell,
  sortBy,
  sortDir = "asc",
  onSort,
  leadingSortKey,
  showGroupCounts = true,
  groups,
  groupIcon = null,
  onGroupDrop,
  primaryRowGesture,
  rowDragHandleOnly, rowDragPreviewLabel, rowDragPreviewCount, onRowDrop, canDropOnRow,
  canDragRow,
  canDropOnGroup,
  mode = "auto",
  preserveMeasuredContainer = false,
  pinLeadColumn = false,
  collapsePinnedLead,
  snapFoldToColumns = false,
  foldFitSettleMs = 0,
  columnOrder,
  onColumnOrderChange,
  columnWidths,
  onColumnWidthChange,
  movableColumnIds,
  resizableColumnIds,
  headerActions,
  trailingHeader,
  renderAfterRows,
  trailingContent,
  renderAfterItem,
  renderAfterGroup,
  renderAfterSubgroup,
  virtualizeRows = false,
  suppressCellTabStops = false,
  navigableHeaderCells = false,
  alignValuesToColumn = false,
  enableRowRangeDrag = false,
  onRowRangeDrag,
  onRowPointerDown,
  preferredActiveCellKey,
  getChildren,
  defaultExpandedRowIds,
  onRowExpandedChange,
  expandRowLabel,
  collapseRowLabel,
  groupCollapse,
  rowExpansion,
  showSelectAll = false,
  allSelected,
  someSelected,
  onSelectAll,
  leadingSortOptions,
  onClearSort,
}: GridTableV2Props<T>) {
  const gridBodyRef = useGridCellTabStops(suppressCellTabStops);
  const [internalCollapsedGroups, setInternalCollapsedGroups] = useState<
    Set<string>
  >(() => new Set());
  const collapsedGroups = groupCollapse
    ? collectCollapsedGroupKeys(groups, groupCollapse.isCollapsed)
    : internalCollapsedGroups;
  const [internalExpandedRowIds, setInternalExpandedRowIds] = useState<
    Set<string>
  >(() => new Set(defaultExpandedRowIds ?? []));
  const expandedRowIds: ExpandedRowLookup =
    rowExpansion && getChildren
      ? { has: (rowId: string) => rowExpansion.isExpanded(rowId) }
      : internalExpandedRowIds;
  const [activeCellKey, setActiveCellKey] = useState<string | null>(null);

  const { orderedColumns, reorder, resize } =
    resolveGridTableV2ColumnControls({
      columns,
      columnOrder,
      columnWidths,
      movableColumnIds,
      onColumnOrderChange,
      onColumnWidthChange,
      resizableColumnIds,
    });
  const {
    ref: containerRef,
    width: containerWidth,
    measured: isContainerMeasured,
  } = useContainerWidth<HTMLDivElement>();

  // ISS-4906: hold fold fitting steady while a resize is in progress.
  const foldFitWidth = useSettledValue(containerWidth, foldFitSettleMs);
  const isNarrowViewport = useMediaQuery(
    GRID_TABLE_V2_NARROW_VIEWPORT_QUERY
  );

  const beginSiblingWalk = () =>
    createSiblingFlattener<T>({ expandedRowIds, getChildren, getRowId });
  const groupedItemsContext = groups
    ? { expandedRowIds, getChildren, getRowId, groups }
    : null;
  const treeHasParents =
    getChildren !== undefined &&
    gridRootItems(items, groups).some(
      (item) => (getChildren(item)?.length ?? 0) > 0
    );
  const ungroupedRows: GridRenderRow<T>[] = groups
    ? []
    : beginSiblingWalk()(items);
  const renderedItems = groupedItemsContext
    ? collectRenderedGroupRows({
        ...groupedItemsContext,
        collapsedGroups,
      }).map(({ item }) => item)
    : ungroupedRows.map(({ item }) => item);
  useGridRenderedItemsChange({
    getRowId,
    onChange: onRenderedItemsChange,
    renderedItems,
  });
  const toggleGroup = (key: string) => {
    const next = nextCollapsedGroupKeys(collapsedGroups, key);
    if (groupCollapse) {
      groupCollapse.setCollapsed(key, next.collapsed);
      return;
    }
    setInternalCollapsedGroups(next.keys);
  };
  const findRenderedItem = (rowId: string): T | undefined =>
    renderedItems.find((candidate) => getRowId(candidate) === rowId);

  const virtualizeBody =
    virtualizeRows && groups === undefined && renderAfterItem === undefined;
  const focusedRowId = useRef<string | null>(null);
  const { attachRowsAnchor, rowWindow, scrollRowIntoView } = useGridRowWindow({
    enabled: virtualizeBody,
    rowCount: ungroupedRows.length,
  });
  const retainedRowIndex = virtualizeBody
    ? ungroupedRows.findIndex((row) => row.rowId === focusedRowId.current)
    : -1;
  const rowPaintPlan = resolveGridRowPaintPlan({
    retainedIndex: retainedRowIndex === -1 ? null : retainedRowIndex,
    rowCount: ungroupedRows.length,
    rowWindow,
  });
  const paintedRows = virtualizeBody
    ? collectPaintedRows(ungroupedRows, rowPaintPlan)
    : ungroupedRows;
  const paintedItems = virtualizeBody
    ? paintedRows.map(({ item }) => item)
    : renderedItems;

  const leadingUtilityFallbackHeader =
    renderLeadingUtility && renderLeadingUtilityInWide ? (
    <span className="sr-only">{leadingUtilityLabel}</span>
      ) : undefined;
  const unresolvedLeadingUtilityHeader =
    leadingUtilityHeader || leadingUtilityFallbackHeader;
  const {
    hasCappedIdentityTrack,
    hasLeadingUtilityTrack,
    isNarrow,
    paintsBodyUtility,
    paintsHeaderUtility,
    pinnedIdentityLeft,
    pinsLeadColumn,
    renderedColumns,
    renderedGridTemplateColumns,
    rendersTrailingTrack,
    tracks,
    utilityColumnPinned,
  } = resolveGridTableV2Layout({
    bodyHasLeadingUtility: renderLeadingUtility != null,
    bodyUtilityInWide: renderLeadingUtilityInWide,
    columns: orderedColumns,
    containerWidth,
    foldFitWidth,
    gridTemplateColumns,
    hasTrailingTrack: Boolean(trailingHeader),
    headerHasLeadingUtility:
      renderLeadingUtilityInWide && Boolean(unresolvedLeadingUtilityHeader),
    isContainerMeasured,
    isNarrowViewport,
    mode,
    pinLeadColumn,
    snapFoldToColumns,
  });
  const firstRenderedItem = paintedItems[0];
  const firstColumnKey = hasLeadingUtilityTrack
    ? UTILITY_CELL_COLUMN_KEY
    : LEAD_CELL_COLUMN_KEY;
  const afterRows = resolveAfterRows({
    collapsedGroups,
    getRowId,
    groups,
    renderAfterGroup,
    renderAfterSubgroup,
    renderAfterItem,
    renderAfterRows,
    renderedItems,
  });
  const firstCellKey = buildFirstCellKey(
    firstRenderedItem === undefined ? undefined : getRowId(firstRenderedItem),
    firstColumnKey,
    afterRows.ids[0]
  );
  const headerCellColumnKeys = navigableHeaderCells
    ? buildHeaderCellColumnKeys(
        renderedColumns.map((column) => column.id),
        paintsHeaderUtility,
        rendersTrailingTrack && typeof trailingHeader === "function"
      )
    : [];
  const groupHeaderRowIds =
    navigableHeaderCells && groups
      ? collectGroupHeaderRowIds(groups, collapsedGroups)
      : [];
  const renderedCellKeys = new Set([
    ...collectRenderedCellKeys({
      dataColumnIds: renderedColumns.map((column) => column.id),
      getRowId,
      hasLeadingUtility: hasLeadingUtilityTrack,
      renderedItems: paintedItems,
    }),
    ...afterRows.ids.flatMap(buildAfterRowCellKeys),
    ...headerCellColumnKeys.map((columnKey) =>
      buildChromeCellKey(HEADER_ROW_ID, columnKey)
    ),
    ...groupHeaderRowIds.map((rowId) =>
      buildChromeCellKey(rowId, GROUP_HEADER_COLUMN_KEY)
    ),
  ]);
  const { attachRowsSpacer, windowedRows } = useGridWindowedRowNavigation({
    attachRowsAnchor,
    enabled: virtualizeBody,
    leadingChromeRowIds: navigableHeaderCells ? [HEADER_ROW_ID] : [],
    onRowKeyboardNavigate,
    renderedItems,
    rows: ungroupedRows,
    rowWindow,
    scrollRowIntoView,
    trailingChromeRowIds:
      afterRows.rowsNode === null ? [] : [AFTER_ROWS_ROW_ID],
  });
  const windowedAriaRowCount =
    ARIA_HEADER_ROW_COUNT +
    ungroupedRows.length +
    (afterRows.rowsNode === null ? 0 : 1);
  const entryCellKey =
    firstCellKey ??
    (headerCellColumnKeys[0] === undefined
      ? null
      : buildChromeCellKey(HEADER_ROW_ID, headerCellColumnKeys[0]));
  const rememberedCellKey =
    activeCellKey && renderedCellKeys.has(activeCellKey) ? activeCellKey : null;
  const preferredCellKey =
    preferredActiveCellKey && renderedCellKeys.has(preferredActiveCellKey)
      ? preferredActiveCellKey
      : null;
  const effectiveActiveCellKey =
    rememberedCellKey ?? preferredCellKey ?? entryCellKey;

  const buildCellNavigationProps = (
    cellKey: string,
    dataRowId?: string
  ): GridCellNavigationProps => ({
    "data-grid-cell": "",
    onFocus: (event: FocusEvent<HTMLDivElement>) => {
      if (event.target === event.currentTarget) {
        focusedRowId.current = dataRowId ?? null;
        setActiveCellKey(cellKey);
      }
    },
    tabIndex: cellKey === effectiveActiveCellKey ? 0 : -1,
  });

  const buildChromeCellProps = (
    rowId: string,
    columnKey: string
  ): GridChromeCellProps => ({
    ...buildCellNavigationProps(buildChromeCellKey(rowId, columnKey)),
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.defaultPrevented) {
        return;
      }
      handleGridCellKeyDown(
        event,
        navigateToRow,
        undefined,
        undefined,
        windowedRows
      );
    },
  });

  // Auto layout, pinned tracks, and ISS-4889 fold fitting use the same
  // measured wrapper as the viewport changes.
  const hasMeasuredContainer =
    mode === "auto" ||
    pinLeadColumn ||
    preserveMeasuredContainer ||
    snapFoldToColumns ||
    cardRender != null;
  const showCards = cardRender != null && isGridTableV2CardMode(mode, containerWidth);
  const collapseLead = canCollapseGridLead({
    collapsedWidth: collapsePinnedLead?.scrollport ? collapsePinnedLead.width : undefined,
    isNarrowViewport,
    isNarrowList: isNarrow,
    pinsLead: pinsLeadColumn,
    showsCards: showCards,
  });
  const collapseLeadRowRef = useGridTableV2LeadCollapse(
    collapseLead ? collapsePinnedLead : undefined,
    tracks.leadColumnIndex - 1,
    renderedGridTemplateColumns
  );
  const hasSelection =
    isNarrow &&
    hasSelectedGridTableV2Row({
      getChildren,
      getRowId,
      groups,
      isRowSelected,
      items,
    });

  const navigateToRow = (
    rowId: string,
    event: KeyboardEvent<HTMLDivElement>
  ) => {
    const destination = findRenderedItem(rowId);
    if (destination) {
      onRowKeyboardNavigate?.(destination, event, renderedItems);
    }
  };

  const reportRangeDrag = (
    rowId: string,
    modifiers: GridSelectionModifiers
  ) => {
    const item = findRenderedItem(rowId);
    if (item) {
      onRowRangeDrag?.(item, modifiers, renderedItems);
    }
  };
  const { nativeRowDragEnabled, rangeDragEnabled, rangeDragNeedsModifier } =
    resolveGridRowGestures({
      enableRowRangeDrag,
      hasDropHandler: onGroupDrop != null || onRowDrop != null,
      hasRangeHandler: onRowRangeDrag != null,
      primaryRowGesture,
      rowDragHandleOnly,
    });
  const isNativeRowDragEnabled = (item: T) =>
    nativeRowDragEnabled && (canDragRow?.(item) ?? true);
  const rowDragStartX = useRef(0);
  const rowDropIndicator = useRowDropIndicator();
  const draggedItemRef = useRef<T | undefined>(undefined);
  const draggingRowRef = useRef<HTMLElement | null>(null);
  const dragPreview = useRef<DragPreviewController>(null);
  const clearDragPreview = () => {
    if (draggingRowRef.current) {
      delete draggingRowRef.current.dataset.dragging;
      draggingRowRef.current = null;
    }
    dragPreview.current?.hide();
  };
  const rangeDragModifierHeld = useAltKeyHeld(
    rangeDragEnabled && rangeDragNeedsModifier
  );
  const rowRangeDrag = useGridRowRangeDrag({
    enabled: rangeDragEnabled,
    isInteractiveTarget: isInteractiveRowClickTarget,
    onExtendToRow: (rowId) =>
      reportRangeDrag(rowId, ROW_DRAG_EXTEND_MODIFIERS),
    onStartAtRow: (rowId) => reportRangeDrag(rowId, ROW_DRAG_ANCHOR_MODIFIERS),
    requireModifier: rangeDragNeedsModifier,
  });
  const { rowContextMenu, touchSelection } = useGridTableV2RowPress({
    enabled: isNarrow,
    getChildren,
    getRowId,
    groups,
    hasSelection,
    items,
    onToggle: onRowSelectionToggle,
    render: renderRowContextMenu,
  });

  const selectionKeys: GridSelectionHandlers | undefined =
    onRowSelectionToggle || onSelectAllRows
      ? {
          onSelectAllRows: onSelectAllRows
            ? () => onSelectAllRows(renderedItems)
            : undefined,
          onToggleRowSelection: onRowSelectionToggle
            ? (rowId: string) => {
                const item = findRenderedItem(rowId);
                if (item) {
                  onRowSelectionToggle(item);
                }
              }
            : undefined,
        }
      : undefined;

  const { expansionKeys, setRowExpanded } = createGridRowExpansionCommands({
    expandedRowIds,
    findRenderedItem,
    getChildren,
    getRowId,
    groups,
    items,
    onRowExpandedChange,
    rowExpansion,
    setInternalExpandedRowIds,
  });

  const renderAfterRow = (
    rowId: string,
    node: ReactNode,
    ariaRowIndex?: number
  ): ReactNode => (
    <GridTableAfterRowProvider
      value={{
        ariaRowIndex,
        columnTracks: tracks,
        gridTemplateColumns: renderedGridTemplateColumns,
        getCellProps: (columnKey: string) => ({
          ...buildCellNavigationProps(buildAfterRowCellKey(rowId, columnKey)),
          onKeyDown: (event: KeyboardEvent<HTMLDivElement>) =>
            handleGridCellKeyDown(
              event,
              navigateToRow,
              undefined,
              undefined,
              windowedRows
            ),
        }),
        isNarrowList: isNarrow,
        // ISS-14493 IL-29: the add row's label pins with the identity column.
        pinnedLead: pinsLeadColumn ? { identityLeft: pinnedIdentityLeft, utilityPinned: utilityColumnPinned } : undefined,
        rowId,
      }}
    >
      {node}
    </GridTableAfterRowProvider>
  );

  const buildGroupHeaderNavigation = (bandKey: string) => {
    if (!navigableHeaderCells) {
      return;
    }
    const rowId = buildGroupHeaderRowId(bandKey);
    return {
      cellProps: buildChromeCellProps(rowId, GROUP_HEADER_COLUMN_KEY),
      rowId,
    };
  };

  let resolvedTrailingHeader: ReactNode;
  if (rendersTrailingTrack && tracks.trailingColumnIndex !== undefined) {
    resolvedTrailingHeader =
      typeof trailingHeader === "function" ? (
        trailingHeader(
          navigableHeaderCells
            ? buildChromeCellProps(HEADER_ROW_ID, TRAILING_HEADER_COLUMN_KEY)
            : undefined,
          tracks.trailingColumnIndex
        )
      ) : (
        <div aria-colindex={tracks.trailingColumnIndex} role="columnheader">
          {trailingHeader}
        </div>
      );
  }

  const renderAfterGroupRow = (groupKey: string): ReactNode => {
    const node = afterRows.groupNodes.get(groupKey);
    return node === undefined
      ? null
      : renderAfterRow(buildAfterGroupRowId(groupKey), node);
  };

  const renderRow = (
    row: GridRenderRow<T>,
    ariaRowIndex?: number
  ): ReactNode =>
    renderGridTableV2Row({
      alignValuesToColumn,
      dragHandleOnly:rowDragHandleOnly,
      rowDropProps: onRowDrop
        ? buildRowDropProps({
            canDropOnRow,
            clearDragPreview,
            draggedItemRef,
            indicator: rowDropIndicator,
            onRowDrop,
            row,
            rowDragStartX,
          })
        : undefined,
      ariaRowIndex,
      buildCellNavigationProps,
      collapseRowLabel,
      columns: renderedColumns,
      expandRowLabel,
      expansionKeys,
      hasLeadingUtilityTrack,
      hasTrailingCell: rendersTrailingTrack,
      isNativeRowDragEnabled,
      isNarrowList: isNarrow,
      compactTreeLead,
      treeHasParents,
      isRowSelected,
      navigateToRow,
      onDragEndRow: () => {
        rowDropIndicator.clear();
        draggedItemRef.current = undefined;
        clearDragPreview();
      },
      onDragStartRow: (event, dragged) => {
        if(rowDragHandleOnly && (!(event.target instanceof Element) || !event.target.closest(GRID_ROW_DRAG_HANDLE_SELECTOR))) {event.preventDefault();return;}
        rowDragStartX.current=event.clientX;
        if (
          isNativeRowDragEnabled(dragged.item) &&
          startGridRowDrag(event, dragged.rowId)
        ) {
          draggedItemRef.current = dragged.item;
          const label = rowDragPreviewLabel?.(dragged.item);
          if (label) {
            draggingRowRef.current = showRowDragPreview(dragPreview.current, event, label, rowDragPreviewCount?.(dragged.item));
          }
        }
      },
      onRowClick,
      pinLeadColumn: pinsLeadColumn,
      collapseLead,
      pinnedIdentityLeft,
      rangeDragModifierHeld,
      renderCell,
      renderLead,
      renderLeadingUtility: paintsBodyUtility
        ? renderLeadingUtility
        : undefined,
      renderedGridTemplateColumns,
      renderedItems,
      row,
      rowContextMenu,
      rowRangeDragProps: rowRangeDrag.rowProps,
      onRowPointerDown,
      selectionKeys,
      staticTableSemantics,
      setRowExpanded,
      touchSelection,
      tracks,
      utilityColumnPinned,
      windowedRows,
    });

  const renderGridItem = (row: GridRenderRow<T>): ReactNode => {
    const afterItem = afterRows.itemNodes.get(row.rowId);
    return (
      <Fragment key={row.rowId}>
        {renderRow(row)}
        {afterItem === undefined
          ? null
          : renderAfterRow(buildAfterItemRowId(row.rowId), afterItem)}
      </Fragment>
    );
  };

  const findItemByDragEvent = (
    event: DragEvent<HTMLElement>
  ): T | undefined => {
    const rowId = event.dataTransfer.getData(GRID_ROW_DRAG_TYPE);
    const item = rowId ? findRenderedItem(rowId) : draggedItemRef.current;
    if (item === undefined || !isNativeRowDragEnabled(item)) {
      return undefined;
    }
    return item;
  };
  const groupDropHandlers = createGroupDropHandlers({
    canDropOnGroup,
    findItemByDragEvent,
    onGroupDrop,
    onGroupTargetOver: rowDropIndicator.markGroup,
  });

  const renderCardItem = createGridTableV2CardRenderer({
    analyticsLabel: `Select ${leadingLabel.toLowerCase()}`,
    afterNodes: afterRows.itemNodes,
    collapseLabel: collapseRowLabel,
    columns: orderedColumns,
    expandLabel: expandRowLabel,
    getCardSelectionLabel,
    isRowSelected,
    onRowClick,
    onRowKeyboardNavigate,
    onRowSelectionToggle,
    onToggleExpanded: setRowExpanded,
    render: cardRender,
    renderedItems,
    rowContextMenu,
  });
  const cardList = cardRender ? (
    <GridTableV2CardList
      afterGroupNodes={afterRows.groupNodes}
      afterRowsNode={afterRows.rowsNode}
      beginSiblingWalk={beginSiblingWalk}
      collapsedGroups={collapsedGroups}
      groupDropHandlers={groupDropHandlers}
      groupIcon={groupIcon}
      groups={groups}
      renderCardItem={renderCardItem}
      showGroupCounts={showGroupCounts}
      toggleGroup={toggleGroup}
      ungroupedRows={ungroupedRows}
    />
  ) : null;

  const flattenGridSiblings = beginSiblingWalk();
  return (
    <>
    <GridTableV2Frame
      ariaColumnCount={tracks.columnCount}
      ariaRowCount={virtualizeBody ? windowedAriaRowCount : undefined}
      cardList={cardList}
      containerRef={containerRef}
      gridBodyRef={gridBodyRef}
      hasMeasuredContainer={hasMeasuredContainer}
      isMultiSelectable={selectionKeys !== undefined}
      isNarrowList={isNarrow}
      isTreeGrid={getChildren !== undefined}
      showCards={showCards}
      staticTableSemantics={staticTableSemantics}
      trailingContent={trailingContent}
    >
      <TableGridHeaderV2
        actions={headerActions}
        collapseLeadRowRef={collapseLeadRowRef}
        ariaRowIndex={virtualizeBody ? ARIA_HEADER_ROW_COUNT : undefined}
        columnTracks={tracks}
        insideAriaTable
        className={isNarrow ? "w-full min-w-0" : undefined}
        columns={renderedColumns.map((column) => ({
          id: column.id,
          label: column.label,
          sortable: onSort != null && column.sortable === true,
          filterable: column.filterable,
          groupable: column.groupable,
          className: column.className,
          tooltip: column.tooltip,
          ariaLabel: column.ariaLabel,
          align: column.align,
        }))}
        gridTemplateColumns={renderedGridTemplateColumns}
        leadingLabel={
          isNarrow ? GRID_TABLE_V2_NARROW_LEADING_LABEL : leadingLabel
        }
        leadingResize={
          !isNarrow && leadingColumnWidth != null && onLeadingColumnWidthChange
            ? {
                width: leadingColumnWidth,
                measureRenderedWidth: hasCappedIdentityTrack || collapseLead,
                onResize: onLeadingColumnWidthChange,
              }
            : undefined
        }
        allSelected={allSelected}
        leadingSortKey={
          leadingSortOptions?.length || !onSort ? undefined : leadingSortKey
        }
        leadingSortOptions={onSort ? leadingSortOptions : undefined}
        leadingTooltip={leadingTooltip}
        onClearSort={onClearSort}
        onSelectAll={onSelectAll}
        isNarrowList={isNarrow}
        showSelectAll={showSelectAll}
        someSelected={someSelected}
        leadingUtilityCell={paintsHeaderUtility && unresolvedLeadingUtilityHeader}
        navigation={
          navigableHeaderCells
            ? {
                getCellProps: (columnKey: string) =>
                  buildChromeCellProps(HEADER_ROW_ID, columnKey),
                rowId: HEADER_ROW_ID,
              }
            : undefined
        }
        onSort={onSort ?? noopSort}
        pinLeadColumn={pinsLeadColumn}
        reorder={isNarrow ? undefined : reorder}
        resize={isNarrow ? undefined : resize}
        sortBy={sortBy ?? null}
        sortDir={sortDir}
        trailingCell={resolvedTrailingHeader}
      />
      {groups ? (
        renderGridTableV2GroupedRows({
          collapsedGroups,
          columnCount: tracks.columnCount,
          flattenGridSiblings,
          groupDropHandlers,
          groupHeaderNavigation: buildGroupHeaderNavigation,
          groupIcon,
          groups,
          isNarrowList: isNarrow,
          pinLabel: pinsLeadColumn,
          leadReservesDisclosureTrack:
            treeHasParents && !(isNarrow && compactTreeLead),
          renderAfterGroupRow,
          renderGridItem,
          showGroupCounts,
          staticTableSemantics,
          toggleGroup,
        })
      ) : (
        renderGridTableV2FlatRows({
          afterRowsNode: afterRows.rowsNode,
          renderAfterRow,
          renderGridItem,
          rows: ungroupedRows,
          windowed: virtualizeBody
            ? {
                ariaRowCount: windowedAriaRowCount,
                ariaRowIndexOffset: ARIA_HEADER_ROW_COUNT,
                attachRowsSpacer,
                plan: rowPaintPlan,
                renderRow,
              }
            : null,
        })
      )}
    </GridTableV2Frame>
    <DragPreviewHost onDocumentDragOver={(event) => rowDropIndicator.releaseUnlessOver(event.target)} ref={dragPreview} />
    {rowContextMenu.menu}
    </>
  );
}

const DEFAULT_LEADING_UTILITY_LABEL = "Actions";
function noopSort() {}

const ARIA_HEADER_ROW_COUNT = 1;
