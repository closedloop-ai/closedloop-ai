"use client";

import { useContainerWidth } from "@closedloop-ai/design-system/hooks/use-container-width";
import { useSettledValue } from "@closedloop-ai/design-system/hooks/use-settled-value";
import { fitGridTemplateToWholeColumns } from "@closedloop-ai/design-system/lib/column-fold";
import {
  CARD_FALLBACK_BREAKPOINT,
  MIN_COLUMN_WIDTH_PX,
  orderColumns,
} from "@closedloop-ai/design-system/lib/column-order";
import {
  FIRST_COLUMN_INDEX,
  resolveGridColumnTracks,
} from "@closedloop-ai/design-system/lib/grid-table-aria";
import { handleGridCellEntryKeyDown } from "@closedloop-ai/design-system/lib/grid-cell-keyboard";
import {
  PINNED_LEAD_CELL_CLASS,
  PINNED_LEAD_EDGE_CLASS,
  PINNED_LEAD_HOVER_TINT_CLASS,
  PINNED_LEAD_SELECTED_TINT_CLASS,
  PINNED_LEAD_TINT_CLASS,
  ROW_HOVER_TINT_CLASS,
  ROW_SELECTED_TINT_CLASS,
} from "@closedloop-ai/design-system/lib/grid-table-pin";
import {
  focusCellFromRowClick,
  GRID_NAV_CELL_ROLE,
  GRID_NAV_TABLE_ROLE,
  isInteractiveRowClickTarget,
  resolveNextGridCell,
  shouldSkipGridNavigation,
} from "@closedloop-ai/design-system/lib/grid-table-navigation";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import { SESSION_REPLAY_BLOCK_PROPS } from "@closedloop-ai/design-system/lib/vocabulary/session-replay-block";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useState,
} from "react";
import { GridTableCardList } from "./grid-table-card-list";
import { GroupSectionHeader } from "./group-section-header";
import { useRowPressMenu } from "../../hooks/use-row-press-menu";
import type { RowContextMenuRenderer } from "./row-context-menu";
import type { SortDirection } from "./sortable-column-header";
import type { TableGridHeaderActions } from "./table-grid-column-menu";
import {
  TableGridHeader,
  type TableGridHeaderAlign,
} from "./table-grid-header";
































































export type GridTableMode = "auto" | "compact" | "expanded";

export type GridTableColumn = {
  id: string;
  label: string;





  className?: string;







  headerAlign?: TableGridHeaderAlign;

  sortable?: boolean;

  tooltip?: string;







  ariaLabel?: string;










  cardLabel?: string;






  filterable?: boolean;
  groupable?: boolean;
  movable?: boolean;
};





export type GridTableGroup<T> = {
  key: string;
  label: string;
  items: T[];

  icon?: ReactNode;
};

type GridTableProps<T> = {
  items: T[];
  getRowId: (item: T) => string;

  columns: readonly GridTableColumn[];

  gridTemplateColumns: string;
  leadingLabel: string;

  renderLead: (item: T) => ReactNode;

  renderCell: (columnId: string, item: T) => ReactNode;

  sortBy?: string | null;
  sortDir?: SortDirection;
  onSort?: (column: string, direction: SortDirection) => void;

  leadingSortKey?: string;





  groups?: GridTableGroup<T>[];

  groupIcon?: ReactNode;






  showGroupCount?: boolean;







  cardRender?: (item: T, columns: readonly GridTableColumn[]) => ReactNode;
  /**
   * A row's right-click context menu items, or `null` for none (ISS-14491).
   * The grid passes the opening request as the second argument.
   */
  renderRowContextMenu?: RowContextMenuRenderer<T>;







  mode?: GridTableMode;










  columnOrder?: readonly string[];
  onColumnOrderChange?: (nextOrder: string[]) => void;












  columnWidths?: Readonly<Record<string, number>>;
  onColumnWidthChange?: (columnId: string, widthPx: number) => void;

































  snapFoldToColumns?: boolean;






























  foldFitSettleMs?: number;






  isRowSelected?: (item: T) => boolean;







  onRowClick?: (item: T) => void;







  keyboardCellNavigation?: boolean;





  renderLeadingUtility?: (item: T) => ReactNode;

  leadingUtilityHeader?: ReactNode;

  headerActions?: TableGridHeaderActions;







  enhancedHeaderInteractions?: boolean;












  pinLeadColumn?: boolean;
};

export function GridTable<T>({
  items,
  getRowId,
  columns,
  gridTemplateColumns,
  leadingLabel,
  renderLead,
  renderCell,
  sortBy,
  sortDir = "asc",
  onSort,
  leadingSortKey,
  groups,
  groupIcon = null,
  showGroupCount = true,
  cardRender,
  renderRowContextMenu,
  mode = "auto",
  columnOrder,
  onColumnOrderChange,
  columnWidths,
  onColumnWidthChange,
  snapFoldToColumns = false,
  foldFitSettleMs = 0,
  isRowSelected,
  onRowClick,
  keyboardCellNavigation = false,
  renderLeadingUtility,
  leadingUtilityHeader,
  headerActions,
  enhancedHeaderInteractions = false,
  pinLeadColumn = false,
}: GridTableProps<T>) {
  const rowPress = useRowPressMenu({ getRowId, items, render: renderRowContextMenu });
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    () => new Set()
  );






  const [activeCellKey, setActiveCellKey] = useState<string | null>(null);





  const orderedColumns = orderColumns(columns, columnOrder);





  const fullColumnOrder =
    columnOrder && columnOrder.length > 0
      ? columnOrder
      : orderedColumns.map((column) => column.id);






  const resize =
    onColumnWidthChange != null
      ? {



          columnIds: Object.keys(columnWidths ?? {}),
          getColumnWidth: (columnId: string) =>
            columnWidths?.[columnId] ?? MIN_COLUMN_WIDTH_PX,
          onResize: onColumnWidthChange,
        }
      : undefined;
  const toggleGroup = (key: string) =>
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });

  const {
    ref: containerRef,
    width: containerWidth,
    measured: isContainerMeasured,
  } = useContainerWidth<HTMLDivElement>();






  const foldFitWidth = useSettledValue(containerWidth, foldFitSettleMs);





  const hasCardFallback = cardRender != null;
  const showCards =
    hasCardFallback &&
    (mode === "compact" ||
      (mode === "auto" && containerWidth < CARD_FALLBACK_BREAKPOINT));






  const renderedGridTemplateColumns =
    snapFoldToColumns && isContainerMeasured
      ? fitGridTemplateToWholeColumns(gridTemplateColumns, foldFitWidth)
      : gridTemplateColumns;


  const hasMeasuredContainer = hasCardFallback || snapFoldToColumns;




  const navigationEnabled = keyboardCellNavigation;
  const tableRole = navigationEnabled ? GRID_NAV_TABLE_ROLE : "table";
  const bodyCellRole = navigationEnabled ? GRID_NAV_CELL_ROLE : "cell";




  const bodyPaintsUtilityCell = renderLeadingUtility != null;
  const headerPaintsUtilityCell = Boolean(leadingUtilityHeader);
  const hasLeadingUtilityTrack = bodyPaintsUtilityCell || headerPaintsUtilityCell;




  const tracks = resolveGridColumnTracks({
    hasLeadingUtility: hasLeadingUtilityTrack,
    dataColumnCount: orderedColumns.length,
  });
  const resolvedLeadingUtilityHeader =
    leadingUtilityHeader ||
    (bodyPaintsUtilityCell ? (
      <span className="sr-only">{DEFAULT_LEADING_UTILITY_LABEL}</span>
    ) : undefined);



  const leadColumnPinned = pinLeadColumn && !bodyPaintsUtilityCell;







  const buildCellNavigationProps = (cellKey: string) => {
    if (!navigationEnabled) {
      return {};
    }
    const isActive = cellKey === effectiveActiveCellKey;
    return {
      "data-grid-cell": "",
      "data-grid-cell-key": cellKey,
      onFocus: () => setActiveCellKey(cellKey),
      onKeyDown: handleCellKeyDown,
      tabIndex: isActive ? 0 : -1,
    } as const;
  };

  const handleCellKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {



    if (handleGridCellEntryKeyDown(event)) {
      return;
    }
    if (
      shouldSkipGridNavigation(event.key, event.target, {
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
      })
    ) {
      return;
    }
    const nextCell = resolveNextGridCell(event.currentTarget, event.key, {
      ctrlKey: event.ctrlKey,
    });
    if (!nextCell) {


      return;
    }




    event.preventDefault();
    if (nextCell === event.currentTarget) {
      return;
    }
    nextCell.focus();
  };


  const renderedItems = groups
    ? groups.flatMap((group) =>
        collapsedGroups.has(group.key) ? [] : group.items
      )
    : items;





  const firstRenderedItem = renderedItems[0];
  const firstColumnKey = hasLeadingUtilityTrack
    ? UTILITY_CELL_KEY
    : LEAD_CELL_KEY;
  const firstCellKey =
    firstRenderedItem === undefined
      ? null
      : `${getRowId(firstRenderedItem)}::${firstColumnKey}`;









  const renderedCellKeys = navigationEnabled
    ? new Set(
        renderedItems.flatMap((item) => {
          const rowId = getRowId(item);
          const rowKeys = [
            `${rowId}::${LEAD_CELL_KEY}`,
            ...orderedColumns.map((column) => `${rowId}::${column.id}`),
          ];
          if (hasLeadingUtilityTrack) {
            rowKeys.unshift(`${rowId}::${UTILITY_CELL_KEY}`);
          }
          return rowKeys;
        })
      )
    : null;
  const effectiveActiveCellKey =
    activeCellKey !== null && renderedCellKeys?.has(activeCellKey) === true
      ? activeCellKey
      : firstCellKey;

  const renderRow = (item: T): ReactNode => {
    const rowId = getRowId(item);
    const selected = isRowSelected?.(item) === true;




    const handleRowClick =
      onRowClick || navigationEnabled
        ? (event: ReactMouseEvent<HTMLDivElement>) => {
            if (!(event.target instanceof HTMLElement)) {
              return;
            }
            if (isInteractiveRowClickTarget(event.target)) {
              return;
            }
            if (navigationEnabled) {
              const cell = focusCellFromRowClick(event.target);
              const cellKey = cell?.dataset.gridCellKey;
              if (cellKey) {
                setActiveCellKey(cellKey);
              }
            }
            onRowClick?.(item);
          }
        : undefined;
    return (
      <div
        className={cn(
          "group grid h-11 min-w-fit items-center border-b bg-[var(--grid-table-surface,var(--background))]",




          selected ? ROW_SELECTED_TINT_CLASS : ROW_HOVER_TINT_CLASS,
          handleRowClick && "cursor-pointer",
          rowPress.className
        )}
        data-analytics-action={handleRowClick ? "true" : undefined}
        data-analytics-label={handleRowClick ? "Select row" : undefined}
        data-grid-row=""
        data-state={selected ? "selected" : undefined}
        key={rowId}
        onClick={handleRowClick}
        {...rowPress.props(item)}
        role="row"
        style={{ gridTemplateColumns: renderedGridTemplateColumns }}



        {...SESSION_REPLAY_BLOCK_PROPS}
      >
        {hasLeadingUtilityTrack ? (



          <div
            aria-colindex={tracks.leadingUtilityColumnIndex}
            className={cn(
              "flex h-full min-w-0 items-center justify-center",
              navigationEnabled &&
                "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            )}
            role={bodyCellRole}
            {...buildCellNavigationProps(`${rowId}::${UTILITY_CELL_KEY}`)}
          >
            {renderLeadingUtility?.(item)}
          </div>
        ) : null}
        <div
          aria-colindex={tracks.leadColumnIndex}
          className={cn(
            "flex min-w-0 flex-col justify-center py-1 pr-3 pl-4",
            navigationEnabled &&
              "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
            leadColumnPinned && [
              PINNED_LEAD_CELL_CLASS,
              PINNED_LEAD_EDGE_CLASS,
              PINNED_LEAD_TINT_CLASS,


              selected
                ? PINNED_LEAD_SELECTED_TINT_CLASS
                : PINNED_LEAD_HOVER_TINT_CLASS,
            ]
          )}
          role={bodyCellRole}
          {...buildCellNavigationProps(`${rowId}::${LEAD_CELL_KEY}`)}
        >
          {renderLead(item)}
        </div>
        {


                                                               }
        {orderedColumns.map((column, index) => (
          <GridTableCell
            cellRole={bodyCellRole}
            colIndex={tracks.dataColumnIndex(index)}
            columnId={column.id}
            key={column.id}
            {...buildCellNavigationProps(`${rowId}::${column.id}`)}
          >
            {renderCell(column.id, item)}
          </GridTableCell>
        ))}
      </div>
    );
  };

  const renderCardItem = (item: T): ReactNode => (
    <div className={rowPress.className} key={getRowId(item)} {...rowPress.props(item)}>
      {cardRender?.(item, orderedColumns)}
    </div>
  );

  const cardList = (
    <GridTableCardList
      collapsedGroups={collapsedGroups}
      groupIcon={groupIcon}
      groups={groups}
      items={items}
      renderCardItem={renderCardItem}
      showGroupCount={showGroupCount}
      toggleGroup={toggleGroup}
    />
  );



  const grid = (
    <div
      aria-colcount={tracks.columnCount}
      className="min-w-fit border-t"
      data-grid-body=""
      role={tableRole}
    >
      <TableGridHeader
        actions={headerActions}
        columnTracks={tracks}
        columns={orderedColumns.map((column) => ({
          id: column.id,
          label: column.label,
          sortable: onSort != null && column.sortable === true,
          className: column.className,
          headerAlign: column.headerAlign,
          tooltip: column.tooltip,
          ariaLabel: column.ariaLabel,
          filterable: column.filterable,
          groupable: column.groupable,
          movable: column.movable,
        }))}
        enhancedHeaderInteractions={enhancedHeaderInteractions}
        gridTemplateColumns={renderedGridTemplateColumns}
        insideAriaTable
        leadingLabel={leadingLabel}
        leadingUtilityHeader={resolvedLeadingUtilityHeader}
        leadingSortKey={onSort ? leadingSortKey : undefined}
        onSort={onSort ?? noopSort}
        pinLeadColumn={leadColumnPinned}
        reorder={
          onColumnOrderChange
            ? { columnOrder: fullColumnOrder, onReorder: onColumnOrderChange }
            : undefined
        }
        resize={resize}
        sortBy={sortBy ?? null}
        sortDir={sortDir}
      />
      {groups
        ? groups.map((group) => {
            const isOpen = !collapsedGroups.has(group.key);






            return (
              <div key={group.key} role="rowgroup">
                <div role="row">
                  <div





                    aria-colindex={FIRST_COLUMN_INDEX}
                    aria-colspan={tracks.columnCount}
                    role="cell"
                  >
                    <GroupSectionHeader
                      count={showGroupCount ? group.items.length : undefined}
                      icon={group.icon ?? groupIcon}
                      isOpen={isOpen}
                      label={group.label}
                      onToggle={() => toggleGroup(group.key)}
                    />
                  </div>
                </div>
                {isOpen ? group.items.map(renderRow) : null}
              </div>
            );
          })
        : items.map(renderRow)}
    </div>
  );




  if (!hasMeasuredContainer) {
    return grid;
  }










  return (
    <div className="w-full" ref={containerRef}>
      {showCards ? cardList : <div className="min-w-fit">{grid}</div>}
      {rowPress.menu}
    </div>
  );
}

export function GridTableCell({
  children,
  className,
  columnId,
  colIndex,
  cellRole = "cell",
  ...navigationProps
}: {
  children?: ReactNode;
  className?: string;







  cellRole?: "cell" | "gridcell";







  "data-grid-cell"?: string;
  "data-grid-cell-key"?: string;
  onFocus?: () => void;
  onKeyDown?: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
  tabIndex?: number;





  columnId?: string;








  colIndex?: number;
}) {
  return (
    <div
      aria-colindex={colIndex}
      className={cn(















        "relative flex h-full min-w-0 items-center gap-2 border-l pr-3 pl-3",



        navigationProps.tabIndex != null &&
          "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        className
      )}
      data-column-id={columnId}
      role={colIndex == null ? undefined : cellRole}
      {...navigationProps}
    >
      {children}
    </div>
  );
}




export {
  buildGridTableCardFields,
  buildGridTableCardHeaderFields,
  GridEmptyValue,
  type GridTableCardField,
  GridTableCard,
  GridTableCardHeaderFields,
  isEmptyCellValue,
} from "./grid-table-card";

function noopSort() {

}


const LEAD_CELL_KEY = "__lead__";

const UTILITY_CELL_KEY = "__utility__";
const DEFAULT_LEADING_UTILITY_LABEL = "Utility";


export const ROW_ACTIONS_COLUMN_ID = "actions";















export const ROW_ACTIONS_COLUMN: GridTableColumn = {
  id: ROW_ACTIONS_COLUMN_ID,
  label: "",
  ariaLabel: "Actions",
  sortable: false,
};
