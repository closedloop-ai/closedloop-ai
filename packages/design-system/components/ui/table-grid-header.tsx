"use client";

import {
  type GridColumnTracks,
  resolveColumnControlName,
  resolveColumnHeaderAriaLabel,
  resolveGridColumnTracks,
} from "@closedloop-ai/design-system/lib/grid-table-aria";
import { PINNED_LEAD_CELL_CLASS } from "@closedloop-ai/design-system/lib/grid-table-pin";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import { InfoIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Checkbox } from "./checkbox";
import {
  ColumnOptionsMenu,
  hasColumnMenuItems,
  type TableGridHeaderActions,
} from "./table-grid-column-menu";
import {
  ColumnDragHandle,
  ColumnResizeHandle,
  handleColumnDrop,
  isColumnDragEvent,
  startColumnDrag,
} from "./table-grid-header-handles";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./dropdown-menu";
import {
  type AriaSort,
  getAriaSort,
  getNextSortDirection,
  SortIndicator,
  type SortDirection,
} from "./sortable-column-header";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

export const TableGridHeaderAlign = {
  Start: "start",
  End: "end",
} as const;
export type TableGridHeaderAlign =
  (typeof TableGridHeaderAlign)[keyof typeof TableGridHeaderAlign];

export type TableGridHeaderColumn = {
  id: string;
  label: string;
  sortable?: boolean;
  className?: string;
  headerAlign?: TableGridHeaderAlign;
  tooltip?: string;
  ariaLabel?: string;
  filterable?: boolean;
  groupable?: boolean;
  movable?: boolean;
};

export type TableGridHeaderReorder = {
  columnOrder: readonly string[];
  onReorder: (nextOrder: string[]) => void;
};

export type TableGridHeaderResize = {
  columnIds: readonly string[];
  getColumnWidth: (columnId: string) => number;
  onResize: (columnId: string, widthPx: number) => void;
};

function HeaderTooltip({
  label,
  text,
  alignEnd,
}: {
  label: string;
  text: string;
  alignEnd?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-label={`${label} help`}
          className={cn(
            "flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground",
            alignEnd ? "mr-1" : "ml-1"
          )}
          type="button"
        >
          <InfoIcon className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-56">{text}</TooltipContent>
    </Tooltip>
  );
}

export type TableGridHeaderSortOption = {
  key: string;
  label: string;
};

type TableGridHeaderProps = {
  gridTemplateColumns: string;
  columns: readonly TableGridHeaderColumn[];
  sortBy: string | null;
  sortDir: SortDirection;
  onSort: (column: string, direction: SortDirection) => void;
  leadingLabel?: string;
  leadingSortKey?: string;
  leadingSortOptions?: readonly TableGridHeaderSortOption[];
  onClearSort?: () => void;
  showSelectAll?: boolean;
  allSelected?: boolean;
  someSelected?: boolean;
  onSelectAll?: (checked: boolean) => void;
  trailingCell?: ReactNode;
  className?: string;
  reorder?: TableGridHeaderReorder;
  resize?: TableGridHeaderResize;
  insideAriaTable?: boolean;
  columnTracks?: GridColumnTracks;
  actions?: TableGridHeaderActions;
  leadingUtilityHeader?: ReactNode;
  enhancedHeaderInteractions?: boolean;
  pinLeadColumn?: boolean;
};

export function TableGridHeader({
  gridTemplateColumns,
  columns,
  sortBy,
  sortDir,
  onSort,
  leadingLabel = "Name",
  leadingSortKey,
  leadingSortOptions,
  onClearSort,
  showSelectAll,
  allSelected,
  someSelected,
  onSelectAll,
  trailingCell,
  className,
  reorder,
  resize,
  insideAriaTable = false,
  actions,
  leadingUtilityHeader,
  enhancedHeaderInteractions = false,
  pinLeadColumn = false,
  columnTracks,
}: TableGridHeaderProps) {
  const hasUtilityCell = Boolean(leadingUtilityHeader);
  const tracks =
    columnTracks ??
    resolveGridColumnTracks({
      hasLeadingUtility: hasUtilityCell,
      dataColumnCount: columns.length,
    });
  return (
    <div
      className={cn(
        "sticky top-0 z-10 grid h-10 min-w-fit border-b bg-[var(--grid-table-surface,var(--background))]",
        className
      )}
      role={insideAriaTable ? "row" : undefined}
      style={{ gridTemplateColumns }}
    >
      {hasUtilityCell ? (
        <div
          aria-colindex={
            insideAriaTable ? tracks.leadingUtilityColumnIndex : undefined
          }
          className="flex min-w-0 items-center justify-center py-2"
          role={insideAriaTable ? "columnheader" : undefined}
        >
          {leadingUtilityHeader}
        </div>
      ) : null}
      <div
        aria-colindex={insideAriaTable ? tracks.leadColumnIndex : undefined}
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
          "flex min-w-0 items-center py-2 pr-3 pl-4",
          enhancedHeaderInteractions && "group/header",
          pinLeadColumn && PINNED_LEAD_CELL_CLASS
        )}
        role={insideAriaTable ? "columnheader" : undefined}
      >
        {showSelectAll && leadingUtilityHeader == null ? (
          <Checkbox
            checked={getSelectAllState(allSelected, someSelected)}
            className="mr-2"
            onCheckedChange={(checked) => onSelectAll?.(checked === true)}
          />
        ) : null}
        <LeadingHeaderControl
          enhancedHeaderInteractions={enhancedHeaderInteractions}
          label={leadingLabel}
          onClearSort={onClearSort}
          onSort={onSort}
          sortBy={sortBy}
          sortDir={sortDir}
          sortKey={leadingSortKey}
          sortOptions={leadingSortOptions}
        />
      </div>

      {columns.map((column, index) => (
        <ColumnHeaderCell
          actions={actions}
          colIndex={
            insideAriaTable
              ? tracks.dataColumnIndex(index)
              : undefined
          }
          column={column}
          key={column.id}
          enhancedHeaderInteractions={enhancedHeaderInteractions}
          onSort={onSort}
          reorder={reorder}
          resize={resize}
          sortBy={sortBy}
          sortDir={sortDir}
        />
      ))}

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
  enhancedHeaderInteractions = false,
}: {
  label: string;
  sortKey?: string;
  sortOptions?: readonly TableGridHeaderSortOption[];
  sortBy: string | null;
  sortDir: SortDirection;
  onSort: (column: string, direction: SortDirection) => void;
  onClearSort?: () => void;
  enhancedHeaderInteractions?: boolean;
}) {
  if (sortOptions?.length) {
    const isActive = sortOptions.some((option) => option.key === sortBy);

    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            className="group/sortbtn flex items-center gap-1 hover:text-foreground"
            type="button"
          >
            <span className="font-medium text-muted-foreground text-xs">
              {label}
            </span>
            <SortIndicator
              className={buildSortIndicatorClass(
                enhancedHeaderInteractions,
                isActive
              )}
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
              <span className="flex-1 text-sm">{option.label}</span>
              <SortIndicator
                className="h-3 w-3"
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
        className="group/sortbtn flex items-center gap-1 hover:text-foreground"
        onClick={() => onSort(sortKey, getNextSortDirection(sortBy === sortKey, sortDir))}
        type="button"
      >
        <span className="font-medium text-muted-foreground text-xs">
          {label}
        </span>
        <SortIndicator
          className={buildSortIndicatorClass(
            enhancedHeaderInteractions,
            sortBy === sortKey
          )}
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
  column,
  sortBy,
  sortDir,
  onSort,
  reorder,
  resize,
  colIndex,
  actions,
  enhancedHeaderInteractions = false,
}: {
  column: TableGridHeaderColumn;
  sortBy: string | null;
  sortDir: SortDirection;
  onSort: (column: string, direction: SortDirection) => void;
  reorder?: TableGridHeaderReorder;
  resize?: TableGridHeaderResize;
  colIndex?: number;
  actions?: TableGridHeaderActions;
  enhancedHeaderInteractions?: boolean;
}) {
  const [isDragging, setIsDragging] = useState(false);
  const [isDropTarget, setIsDropTarget] = useState(false);
  const label = (
    <span className="truncate font-medium text-muted-foreground text-xs">
      {column.label}
    </span>
  );
  const canReorder =
    reorder != null && reorder.columnOrder.includes(column.id);
  const canResize = resize != null && resize.columnIds.includes(column.id);
  const controlName = resolveColumnControlName(
    column.label,
    column.id,
    column.ariaLabel
  );
  const hasMenu = hasColumnMenuItems({
    actions,
    filterable: column.filterable,
    groupable: column.groupable,
    movable: column.movable,
  });
  const alignHeaderEnd = column.headerAlign === TableGridHeaderAlign.End;
  const sortIndicator = (
    <SortIndicator
      className={buildSortIndicatorClass(
        enhancedHeaderInteractions,
        sortBy === column.id
      )}
      direction={sortDir}
      isActive={sortBy === column.id}
    />
  );
  const headerTooltip = column.tooltip ? (
    <HeaderTooltip
      alignEnd={alignHeaderEnd}
      label={controlName}
      text={column.tooltip}
    />
  ) : null;
  return (
    <div
      aria-colindex={colIndex}
      aria-label={
        colIndex == null
          ? undefined
          : resolveColumnHeaderAriaLabel(
              column.label,
              column.id,
              column.ariaLabel
            )
      }
      aria-sort={
        colIndex != null && column.sortable
          ? getAriaSort(sortBy === column.id, sortDir)
          : undefined
      }
      className={cn(
        "relative flex h-10 min-w-0 items-center border-l py-2 pr-3 pl-3",
        canReorder && "cursor-grab active:cursor-grabbing",
        alignHeaderEnd && "justify-end",
        enhancedHeaderInteractions && "transition-colors duration-100",
        (canReorder ||
          canResize ||
          hasMenu ||
          (enhancedHeaderInteractions && column.sortable === true)) &&
          "group/header",
        hasMenu && "hover:bg-muted/40",
        isDragging && enhancedHeaderInteractions && "opacity-45",
        isDropTarget &&
          enhancedHeaderInteractions &&
          "before:absolute before:top-1 before:bottom-1 before:-left-px before:w-0.5 before:rounded-full before:bg-primary",
        column.className
      )}
      data-column-id={column.id}
      onDragEnd={
        canReorder
          ? () => {
              setIsDragging(false);
              setIsDropTarget(false);
            }
          : undefined
      }
      onDragEnter={
        canReorder
          ? (event) => {
              if (!isDragging && isColumnDragEvent(event)) {
                setIsDropTarget(true);
              }
            }
          : undefined
      }
      onDragLeave={
        canReorder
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
      draggable={canReorder}
      onDragOver={canReorder ? (event) => event.preventDefault() : undefined}
      onDragStart={
        canReorder
          ? (event) => {
              if (startColumnDrag(event, column.id)) {
                setIsDragging(true);
              }
            }
          : undefined
      }
      onDrop={
        canReorder
          ? (event) => {
              setIsDropTarget(false);
              handleColumnDrop(event, reorder, column.id);
            }
          : undefined
      }
      role={colIndex == null ? undefined : "columnheader"}
    >
      {canReorder ? (
        <ColumnDragHandle
          columnId={column.id}
          label={controlName}
          reorder={reorder}
        />
      ) : null}
      {canResize ? (
        <ColumnResizeHandle
          columnId={column.id}
          enhancedHeaderInteractions={enhancedHeaderInteractions}
          label={controlName}
          resize={resize}
        />
      ) : null}
      {alignHeaderEnd ? headerTooltip : null}
      {column.sortable ? (
        <button
          aria-label={resolveColumnHeaderAriaLabel(
            column.label,
            column.id,
            column.ariaLabel
          )}
          className={cn(
            "group/sortbtn flex min-w-0 items-center gap-1 overflow-hidden hover:text-foreground",
            alignHeaderEnd ? "shrink" : "flex-1"
          )}
          onClick={() =>
            onSort(column.id, getNextSortDirection(sortBy === column.id, sortDir))
          }
          type="button"
        >
          {alignHeaderEnd ? sortIndicator : null}
          {label}
          {alignHeaderEnd ? null : sortIndicator}
        </button>
      ) : (
        label
      )}
      {alignHeaderEnd ? null : headerTooltip}
      {hasMenu && actions ? (
        <ColumnOptionsMenu
          actions={actions}
          columnId={column.id}
          filterable={column.filterable}
          groupable={column.groupable}
          label={controlName}
          movable={column.movable}
          onSort={onSort}
          sortable={column.sortable}
          sortDir={sortDir}
        />
      ) : null}
    </div>
  );
}

function getLeadingAriaSort(
  sortBy: string | null,
  sortDir: SortDirection,
  sortKey?: string,
  sortOptions?: readonly TableGridHeaderSortOption[]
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

function buildSortIndicatorClass(enhanced: boolean, isActive: boolean): string {
  return cn(
    "size-3 shrink-0",
    enhanced &&
      !isActive &&
      "opacity-0 transition-opacity duration-100 group-hover/header:opacity-60 group-focus-visible/sortbtn:opacity-60"
  );
}
