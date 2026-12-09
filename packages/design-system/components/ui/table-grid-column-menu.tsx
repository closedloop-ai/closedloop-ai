"use client";

import type { ColumnMovePlacement } from "@closedloop-ai/design-system/lib/column-order";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ChevronDownIcon,
  ChevronsLeftIcon,
  ChevronsRightIcon,
  FilterIcon,
  Rows3Icon,
  ArrowUpIcon,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "./dropdown-menu";
import { useRef } from "react";
import type { SortDirection } from "./sortable-column-header";


export type TableGridHeaderActions = {
  onFilter?: (columnId: string) => void;
  onGroup?: (columnId: string) => void;
  onMove?: (columnId: string, direction: ColumnMovePlacement) => void;
};

export const COLUMN_MENU_TRIGGER_CLASS = cn(
  "ml-auto flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground opacity-0",
  "transition-[opacity,background-color,color] duration-100",
  "hover:bg-muted hover:text-foreground",
  "focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
  "group-hover/header:opacity-100",
  "data-[state=open]:bg-muted data-[state=open]:text-foreground data-[state=open]:opacity-100"
);

export function hasColumnMenuItems({
  actions,
  filterable,
  groupable,
  movable,
}: {
  actions?: TableGridHeaderActions;
  filterable?: boolean;
  groupable?: boolean;
  movable?: boolean;
}): boolean {
  if (actions == null) {
    return false;
  }
  return (
    (filterable === true && actions.onFilter != null) ||
    (groupable === true && actions.onGroup != null) ||
    (movable === true && actions.onMove != null)
  );
}

export function ColumnOptionsMenu({
  actions,
  columnId,
  filterable = false,
  groupable = false,
  label,
  movable = false,
  onSort,
  sortable = false,
  sortDir,
}: {
  actions: TableGridHeaderActions;
  columnId: string;
  filterable?: boolean;
  groupable?: boolean;
  label: string;
  movable?: boolean;
  onSort: (column: string, direction: SortDirection) => void;
  sortable?: boolean;
  sortDir: SortDirection;
}) {
  const showFilter = filterable && actions.onFilter != null;
  const showGroup = groupable && actions.onGroup != null;
  const showMove = movable && actions.onMove != null;
  const filterHandedOff = useRef(false);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          aria-label={`${label} column options`}
          className={COLUMN_MENU_TRIGGER_CLASS}
          data-no-column-drag
          draggable={false}
          type="button"
        >
          <ChevronDownIcon className="size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-56"
        onCloseAutoFocus={(event) => {
          if (filterHandedOff.current) {
            filterHandedOff.current = false;
            event.preventDefault();
          }
        }}
      >
        {sortable ? (
          <>
            <DropdownMenuItem
              onSelect={() => onSort(columnId, "asc")}
            >
              <ArrowUpIcon />
              Sort ascending
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => onSort(columnId, "desc")}
            >
              <ArrowDownIcon />
              Sort descending
            </DropdownMenuItem>
          </>
        ) : null}
        {showFilter ? (
          <DropdownMenuItem
            onSelect={() => {
              filterHandedOff.current = true;
              actions.onFilter?.(columnId);
            }}
          >
            <FilterIcon />
            Filter
          </DropdownMenuItem>
        ) : null}
        {showGroup ? (
          <DropdownMenuItem
            onSelect={() => actions.onGroup?.(columnId)}
          >
            <Rows3Icon />
            Group by this column
          </DropdownMenuItem>
        ) : null}
        {showMove ? (
          <>
            {sortable || showFilter || showGroup ? (
              <DropdownMenuSeparator />
            ) : null}
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <ArrowRightIcon />
                Move
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuItem
                  onSelect={() => actions.onMove?.(columnId, "start")}
                >
                  <ChevronsLeftIcon />
                  To start
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => actions.onMove?.(columnId, "left")}
                >
                  <ArrowLeftIcon />
                  Left
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => actions.onMove?.(columnId, "right")}
                >
                  <ArrowRightIcon />
                  Right
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => actions.onMove?.(columnId, "end")}
                >
                  <ChevronsRightIcon />
                  To end
                </DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
