// biome-ignore-all lint/a11y/noNoninteractiveElementInteractions: Preserve the approved Generic Artifact prototype interaction contract in this v2 component.
// biome-ignore-all lint/a11y/noStaticElementInteractions: Preserve the approved Generic Artifact prototype interaction contract in this v2 component.
// biome-ignore-all lint/complexity/noExcessiveCognitiveComplexity: Preserve the approved Generic Artifact prototype behavior in this v2 component.
// biome-ignore-all lint/complexity/useOptionalChain: Preserve exact boolean values in this v2 component.
// biome-ignore-all lint/style/noNestedTernary: Preserve the approved Generic Artifact prototype render branches in this v2 component.
"use client";


import { GRID_TABLE_V2_DEFAULT_LEADING_LABEL } from "@closedloop-ai/design-system/lib/grid-table-v2-constants";
import { Checkbox } from "@closedloop-ai/design-system/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@closedloop-ai/design-system/components/ui/dropdown-menu";
import {
  type AriaSort,
  getAriaSort,
  getNextSortDirection,
  type SortDirection,
  SortIndicator,
} from "@closedloop-ai/design-system/components/ui/sortable-column-header";
import {
  type ColumnMovePlacement,
  moveColumn,
} from "@closedloop-ai/design-system/lib/column-order";
import {
  ColumnAlignment,
} from "@closedloop-ai/design-system/lib/column-registry";
import {
  buildChromeRowProps,
  type GridChromeCellProps,
  NAVIGABLE_CHROME_CELL_CLASS,
} from "@closedloop-ai/design-system/lib/grid-table-v2-chrome-rows";
import {
  LEAD_CELL_COLUMN_KEY,
  LEADING_COLUMN_DATA_ID,
  UTILITY_CELL_COLUMN_KEY,
} from "@closedloop-ai/design-system/lib/grid-table-v2-rows";
import {
  type GridColumnTracks,
  resolveColumnControlName,
  resolveColumnHeaderAriaLabel,
  resolveGridColumnTracks,
} from "@closedloop-ai/design-system/lib/grid-table-aria";
import {
  PINNED_LEAD_AFTER_UTILITY_CELL_CLASS,
  PINNED_LEAD_CELL_CLASS,
  PINNED_LEAD_EDGE_CLASS,
  PINNED_LEAD_HEADER_HOVER_TINT_CLASS,
  PINNED_LEAD_TINT_CLASS,
  PINNED_HEADER_RULE_CLASS,
  PINNED_HEADER_STACKING_CLASS,
  PINNED_LEAD_UTILITY_CELL_CLASS,
  resolveLeadingUtilityPinOffset,
} from "@closedloop-ai/design-system/lib/grid-table-pin";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import { type ReactNode, type Ref, useState } from "react";
import type { TableGridHeaderV2Resize } from "./grid-table-v2-cell";
import {
  COLUMN_DRAG_DATA_TYPE,
  ColumnResizeHandle,
  handleColumnDrop,
} from "./table-grid-header-v2-handles";
import {
  HeaderActionsMenu,
  HeaderLabel,
} from "./table-grid-header-v2-label";

export type TableGridHeaderV2Column = {
  id: string;
  label: string;
  sortable?: boolean;
  filterable?: boolean;
  groupable?: boolean;
  className?: string;
  tooltip?: string;
  ariaLabel?: string;
  align?: ColumnAlignment;
};

export type TableGridHeaderV2Reorder = {
  columnOrder: readonly string[];
  onReorder: (nextOrder: string[]) => void;
  movableColumnIds?: readonly string[];
};

export type { TableGridHeaderV2Resize } from "./grid-table-v2-cell";

export type TableGridHeaderV2SortOption = {
  key: string;
  label: string;
};

export type TableGridHeaderV2Actions = {
  getFilterContent?: (columnId: string) => ReactNode;
  onFilterOpenChange?: (columnId: string, open: boolean) => void;
  onFilter?: (columnId: string) => void;
  onGroup?: (columnId: string) => void;
  onMove?: (columnId: string, direction: ColumnMovePlacement) => void;
};

type TableGridHeaderV2Props = {
  gridTemplateColumns: string;
  columns: readonly TableGridHeaderV2Column[];
  sortBy: string | null;
  sortDir: SortDirection;
  onSort: (column: string, direction: SortDirection) => void;
  leadingLabel?: string;
  leadingTooltip?: string;
  leadingResize?: {
    width: number;
    /** The responsive grid can display a different width from the saved one. */
    measureRenderedWidth?: boolean;
    onResize: (widthPx: number) => void;
  };
  leadingSortKey?: string;
  leadingSortOptions?: readonly TableGridHeaderV2SortOption[];
  onClearSort?: () => void;
  showSelectAll?: boolean;
  isNarrowList?: boolean;
  allSelected?: boolean;
  someSelected?: boolean;
  onSelectAll?: (checked: boolean) => void;
  showRankSlot?: boolean;
  leadingUtilityCell?: ReactNode;
  trailingCell?: ReactNode;
  className?: string;
  reorder?: TableGridHeaderV2Reorder;
  resize?: TableGridHeaderV2Resize;
  pinLeadColumn?: boolean;
  /** The scroll controller measures the lead track from this row. */
  collapseLeadRowRef?: Ref<HTMLDivElement>;
  actions?: TableGridHeaderV2Actions;
  insideAriaTable?: boolean;
  ariaRowIndex?: number;
  columnTracks?: GridColumnTracks;
  navigation?: {
    rowId: string;
    getCellProps: (columnKey: string) => GridChromeCellProps;
  };
};

export function TableGridHeaderV2({
  gridTemplateColumns,
  columns,
  sortBy,
  sortDir,
  onSort,
  leadingLabel = GRID_TABLE_V2_DEFAULT_LEADING_LABEL,
  leadingTooltip,
  leadingResize,
  leadingSortKey,
  leadingSortOptions,
  onClearSort,
  showSelectAll,
  isNarrowList = false,
  allSelected,
  someSelected,
  onSelectAll,
  showRankSlot = false,
  leadingUtilityCell,
  trailingCell,
  className,
  reorder,
  resize,
  pinLeadColumn = false,
  collapseLeadRowRef,
  actions,
  insideAriaTable = false,
  ariaRowIndex,
  navigation,
  columnTracks,
}: TableGridHeaderV2Props) {
  const hasUtilityCell = Boolean(leadingUtilityCell);
  const tracks =
    columnTracks ??
    resolveGridColumnTracks({
      hasLeadingUtility: hasUtilityCell,
      dataColumnCount: columns.length,
    });
  const leadingRendersNamedControl = Boolean(
    leadingResize || leadingSortKey || leadingSortOptions?.length
  );
  const leadingHeaderName =
    insideAriaTable && leadingRendersNamedControl
      ? resolveColumnControlName(
          leadingLabel,
          leadingSortKey ?? LEADING_COLUMN_DATA_ID
        )
      : undefined;
  return (
    <div
      className={cn(
        "sticky top-0 z-10 grid h-[35px] min-w-fit border-b bg-[var(--grid-table-surface,var(--background))]",
        className
      )}
      aria-rowindex={insideAriaTable ? ariaRowIndex : undefined}
      ref={collapseLeadRowRef}
      role={insideAriaTable ? "row" : undefined}
      style={{ gridTemplateColumns }}
      {...(navigation ? buildChromeRowProps(navigation.rowId) : undefined)}
    >
      {hasUtilityCell ? (
        <div
          aria-colindex={
            insideAriaTable ? tracks.leadingUtilityColumnIndex : undefined
          }
          className={cn(
            "flex min-w-0 items-center",
            navigation && NAVIGABLE_CHROME_CELL_CLASS,
            pinLeadColumn && [
              PINNED_LEAD_UTILITY_CELL_CLASS,
              PINNED_HEADER_STACKING_CLASS,
              PINNED_HEADER_RULE_CLASS,
            ]
          )}
          role={insideAriaTable ? "columnheader" : undefined}
          {...navigation?.getCellProps(UTILITY_CELL_COLUMN_KEY)}
        >
          {leadingUtilityCell}
        </div>
      ) : showRankSlot ? (
        <div />
      ) : null}
      <div
        aria-colindex={insideAriaTable ? tracks.leadColumnIndex : undefined}
        aria-label={leadingHeaderName}
        aria-sort={
          insideAriaTable
            ? getLeadingAriaSort(
                sortBy,
                sortDir,
                leadingSortKey,
                leadingSortOptions
              )
            : undefined
        }
        className={cn(
          "group/header relative flex min-w-0 items-center py-0 pr-2 transition-colors",
          hasUtilityCell || showRankSlot ? "pl-3" : "pl-4",
          navigation && NAVIGABLE_CHROME_CELL_CLASS,
          pinLeadColumn &&
            (hasUtilityCell
              ? PINNED_LEAD_AFTER_UTILITY_CELL_CLASS
              : PINNED_LEAD_CELL_CLASS),
          pinLeadColumn && [
            PINNED_HEADER_STACKING_CLASS,
            PINNED_HEADER_RULE_CLASS,
            PINNED_LEAD_EDGE_CLASS,
          ],
          pinLeadColumn
            ? [PINNED_LEAD_TINT_CLASS, PINNED_LEAD_HEADER_HOVER_TINT_CLASS]
            : "hover:bg-muted/40"
        )}
        data-column-id={LEADING_COLUMN_DATA_ID}
        data-grid-lead-header={collapseLeadRowRef ? "" : undefined}
        role={insideAriaTable ? "columnheader" : undefined}
        style={
          pinLeadColumn && hasUtilityCell
            ? { left: resolveLeadingUtilityPinOffset(gridTemplateColumns) }
            : undefined
        }
        {...navigation?.getCellProps(LEAD_CELL_COLUMN_KEY)}
      >
        {leadingResize ? (
          <ColumnResizeHandle
            atScrollEdge={columns.length === 0 && !trailingCell}
            columnId={LEADING_COLUMN_DATA_ID}
            label={resolveColumnControlName(
              leadingLabel,
              LEADING_COLUMN_DATA_ID
            )}
            measureRenderedWidth={leadingResize.measureRenderedWidth}
            resize={{
              columnIds: [LEADING_COLUMN_DATA_ID],
              getColumnWidth: () => leadingResize.width,
              onResize: (_columnId, widthPx) => leadingResize.onResize(widthPx),
            }}
          />
        ) : null}
        {showSelectAll ? (
          <span
            className={cn(
              "flex size-7 shrink-0 items-center justify-center",
              isNarrowList && "ml-1"
            )}
          >
            <Checkbox
              aria-label={allSelected ? "Deselect all" : "Select all"}
              checked={getSelectAllState(allSelected, someSelected)}
              className={isNarrowList ? "size-6" : undefined}
              onCheckedChange={(checked) => onSelectAll?.(checked === true)}
            />
          </span>
        ) : null}
        <LeadingHeaderControl
          actions={actions}
          label={leadingLabel}
          onClearSort={onClearSort}
          onSort={onSort}
          sortBy={sortBy}
          sortDir={sortDir}
          sortKey={leadingSortKey}
          sortOptions={leadingSortOptions}
          tooltip={leadingTooltip}
        />
      </div>

      {columns.map((column, index) => (
        <ColumnHeaderCell
          actions={actions}
          atScrollEdge={index === columns.length - 1 && !trailingCell}
          colIndex={
            insideAriaTable
              ? tracks.dataColumnIndex(index)
              : undefined
          }
          column={column}
          key={column.id}
          navigationProps={navigation?.getCellProps(column.id)}
          onSort={onSort}
          reorder={reorder}
          resize={resize}
          sortBy={sortBy}
          sortDir={sortDir}
        />
      ))}

      {
                                                                          }
      {trailingCell}
    </div>
  );
}

function LeadingHeaderControl({
  label,
  sortKey,
  sortOptions,
  sortBy,
  sortDir,
  onSort,
  onClearSort,
  actions,
  tooltip,
}: {
  label: string;
  sortKey?: string;
  sortOptions?: readonly TableGridHeaderV2SortOption[];
  sortBy: string | null;
  sortDir: SortDirection;
  onSort: (column: string, direction: SortDirection) => void;
  onClearSort?: () => void;
  actions?: TableGridHeaderV2Actions;
  tooltip?: string;
}) {
  if (sortKey && actions) {
    return (
      <HeaderActionsMenu
        actions={actions}
        columnId={sortKey}
        controlName={resolveColumnControlName(label, sortKey)}
        filterable={false}
        groupable={false}
        label={label}
        onSort={onSort}
        sortBy={sortBy}
        sortDir={sortDir}
        tooltip={tooltip}
      />
    );
  }
  if (sortOptions?.length) {
    const isActive = sortOptions.some((option) => option.key === sortBy);

    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            className="flex items-center gap-1 hover:text-foreground"
            type="button"
          >
            <span className="min-w-0 truncate font-medium text-muted-foreground text-xs">
              {label}
            </span>
            <SortIndicator
              className="size-3 shrink-0"
              direction={sortDir}
              isActive={isActive}
            />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {sortOptions.map((option) => (
            <DropdownMenuItem
              key={option.key}
              onClick={() => {
                if (sortBy !== option.key) {
                  onSort(option.key, "asc");
                } else if (sortDir === "asc") {
                  onSort(option.key, "desc");
                } else {
                  onClearSort?.();
                }
              }}
            >
              <span className="flex-1">{option.label}</span>
              {
                                                                      }
              <SortIndicator
                className="size-3 shrink-0"
                direction={sortDir}
                isActive={sortBy === option.key}
              />
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  if (sortKey) {
    return (
      <button
        className="flex items-center gap-1 hover:text-foreground"
        onClick={() =>
          onSort(sortKey, getNextSortDirection(sortBy === sortKey, sortDir))
        }
        type="button"
      >
        <span className="font-medium text-muted-foreground text-xs">
          {label}
        </span>
        <SortIndicator
          className="h-3 w-3"
          direction={sortDir}
          isActive={sortBy === sortKey}
        />
      </button>
    );
  }

  return (
    <span className="font-medium text-muted-foreground text-xs">{label}</span>
  );
}

function getSelectAllState(
  allSelected?: boolean,
  someSelected?: boolean
): boolean | "indeterminate" {
  if (allSelected) {
    return true;
  }
  if (someSelected) {
    return "indeterminate";
  }
  return false;
}

function ColumnHeaderCell({
  atScrollEdge,
  column,
  sortBy,
  sortDir,
  onSort,
  reorder,
  resize,
  actions,
  colIndex,
  navigationProps,
}: {
  atScrollEdge: boolean;
  column: TableGridHeaderV2Column;
  sortBy: string | null;
  sortDir: SortDirection;
  onSort: (column: string, direction: SortDirection) => void;
  reorder?: TableGridHeaderV2Reorder;
  resize?: TableGridHeaderV2Resize;
  actions?: TableGridHeaderV2Actions;
  colIndex?: number;
  navigationProps?: GridChromeCellProps;
}) {
  const [isDragging, setIsDragging] = useState(false);
  const [isDropTarget, setIsDropTarget] = useState(false);
  const isOrderedColumn =
    reorder != null && reorder.columnOrder.includes(column.id);
  const canReorder =
    isOrderedColumn && (reorder.movableColumnIds?.includes(column.id) ?? true);
  const alignEnd = column.align === ColumnAlignment.End;
  const canResize = resize != null && resize.columnIds.includes(column.id);
  const controlName = resolveColumnControlName(
    column.label,
    column.id,
    column.ariaLabel
  );
  const moveReorderableColumn = (direction: ColumnMovePlacement) => {
    if (!(canReorder && reorder)) {
      return;
    }
    const currentIndex = reorder.columnOrder.indexOf(column.id);
    const targetIndex =
      direction === "start"
        ? 0
        : direction === "end"
          ? reorder.columnOrder.length - 1
          : direction === "left"
            ? currentIndex - 1
            : currentIndex + 1;
    if (targetIndex < 0 || targetIndex >= reorder.columnOrder.length) {
      return;
    }
    reorder.onReorder(
      moveColumn(reorder.columnOrder, currentIndex, targetIndex)
    );
  };
  const resolvedActions =
    actions || canReorder
      ? {
          ...actions,
          onMove:
            actions?.onMove ??
            ((_columnId: string, direction: ColumnMovePlacement) =>
              moveReorderableColumn(direction)),
        }
      : undefined;
  const showsOptionsMenu = Boolean(
    resolvedActions &&
      (column.sortable ||
        (column.filterable &&
          (resolvedActions.getFilterContent || resolvedActions.onFilter)) ||
        (column.groupable && resolvedActions.onGroup) ||
        canReorder)
  );
  const rendersNamedControl =
    showsOptionsMenu || canResize || Boolean(column.sortable);
  return (
    <div
      aria-colindex={colIndex}
      aria-label={
        colIndex === undefined
          ? undefined
          : rendersNamedControl
            ? controlName
            : resolveColumnHeaderAriaLabel(
                column.label,
                column.id,
                column.ariaLabel
              )
      }
      aria-sort={
        colIndex !== undefined && column.sortable
          ? getAriaSort(sortBy === column.id, sortDir)
          : undefined
      }
      className={cn(
        "relative flex h-[35px] min-w-0 items-center border-l py-0 pl-3 transition-colors hover:bg-muted/40",
        alignEnd ? "justify-end pr-3" : "pr-2",
        (canReorder || canResize) && "group/header",
        isDragging && "opacity-[0.45]",
        isDropTarget &&
          "shadow-[inset_2px_0_0_var(--primary)] before:absolute before:top-1 before:bottom-1 before:-left-px before:w-0.5 before:rounded-full before:bg-primary",
        navigationProps && NAVIGABLE_CHROME_CELL_CLASS,
        column.className
      )}
      data-column-id={column.id}
      draggable={canReorder}
      role={colIndex === undefined ? undefined : "columnheader"}
      {...navigationProps}
      onDragEnd={
        canReorder
          ? () => {
              setIsDragging(false);
              setIsDropTarget(false);
            }
          : undefined
      }
      onDragEnter={
        isOrderedColumn
          ? (event) => {
              if (event.dataTransfer.types.includes(COLUMN_DRAG_DATA_TYPE)) {
                setIsDropTarget(true);
              }
            }
          : undefined
      }
      onDragLeave={
        isOrderedColumn
          ? (event) => {
              if (
                event.relatedTarget instanceof Node &&
                event.currentTarget.contains(event.relatedTarget)
              ) {
                return;
              }
              setIsDropTarget(false);
            }
          : undefined
      }
      onDragOver={
        isOrderedColumn
          ? (event) => {
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
            }
          : undefined
      }
      onDragStart={
        canReorder
          ? (event) => {
              if (
                event.target instanceof Element &&
                event.target.closest("[data-no-column-drag]")
              ) {
                event.preventDefault();
                return;
              }
              event.dataTransfer.setData(COLUMN_DRAG_DATA_TYPE, column.id);
              event.dataTransfer.effectAllowed = "move";
              setIsDragging(true);
            }
          : undefined
      }
      onDrop={
        isOrderedColumn
          ? (event) => {
              setIsDropTarget(false);
              handleColumnDrop(event, reorder, column.id);
            }
          : undefined
      }
    >
      {canResize ? (
        <ColumnResizeHandle
          atScrollEdge={atScrollEdge}
          columnId={column.id}
          label={controlName}
          resize={resize}
        />
      ) : null}
      {showsOptionsMenu && resolvedActions ? (
        <HeaderActionsMenu
          actions={resolvedActions}
          alignEnd={alignEnd}
          columnId={column.id}
          controlName={controlName}
          draggable={canReorder}
          filterable={column.filterable}
          groupable={column.groupable}
          label={column.label}
          movable={canReorder}
          onSort={onSort}
          sortable={column.sortable}
          sortBy={sortBy}
          sortDir={sortDir}
          tooltip={
            column.tooltip ??
            (canReorder ? "Drag to reorder column" : undefined)
          }
        />
      ) : column.sortable ? (
        <button
          aria-label={resolveColumnHeaderAriaLabel(
            column.label,
            column.id,
            column.ariaLabel
          )}
          className={cn(
            "flex items-center gap-1 overflow-hidden hover:text-foreground",
            alignEnd ? "min-w-0" : "flex-1"
          )}
          onClick={() =>
            onSort(
              column.id,
              getNextSortDirection(sortBy === column.id, sortDir)
            )
          }
          type="button"
        >
          {alignEnd ? (
            <SortIndicator
              className="h-3 w-3"
              direction={sortDir}
              isActive={sortBy === column.id}
            />
          ) : null}
          <HeaderLabel
            alignEnd={alignEnd}
            draggable={canReorder}
            label={column.label}
            tooltip={
              column.tooltip ??
              (canReorder ? "Drag to reorder column" : undefined)
            }
          />
          {alignEnd ? null : (
            <SortIndicator
              className="h-3 w-3"
              direction={sortDir}
              isActive={sortBy === column.id}
            />
          )}
        </button>
      ) : (
        <HeaderLabel
          alignEnd={alignEnd}
          draggable={canReorder}
          label={column.label}
          tooltip={
            column.tooltip ??
            (canReorder ? "Drag to reorder column" : undefined)
          }
        />
      )}
    </div>
  );
}

function getLeadingAriaSort(
  sortBy: string | null,
  sortDir: SortDirection,
  sortKey?: string,
  sortOptions?: readonly TableGridHeaderV2SortOption[]
): AriaSort | undefined {
  if (sortOptions?.length) {
    return getAriaSort(
      sortOptions.some((option) => option.key === sortBy),
      sortDir
    );
  }
  if (sortKey) {
    return getAriaSort(sortBy === sortKey, sortDir);
  }
  return undefined;
}
