"use client";


import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@closedloop-ai/design-system/components/ui/dropdown-menu";
import {
  getNextSortDirection,
  type SortDirection,
  SortIndicator,
} from "@closedloop-ai/design-system/components/ui/sortable-column-header";
import type { ColumnMovePlacement } from "@closedloop-ai/design-system/lib/column-order";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import {
  ArrowDownIcon,
  ArrowLeftRightIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  FilterIcon,
  Rows3Icon,
} from "lucide-react";
import { useEffect, useRef } from "react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "./grid-table-v2-tooltip";
import type { TableGridHeaderV2Actions } from "./table-grid-header-v2";

export function HeaderLabel({
  alignEnd,
  draggable,
  label,
  tooltip,
}: {
  alignEnd?: boolean;
  draggable?: boolean;
  label: string;
  tooltip?: string;
}) {
  const labelNode = (
    <span
      className={cn(
        "line-clamp-2 min-w-0 whitespace-normal font-medium text-[11px] text-muted-foreground leading-[1.25]",
        alignEnd ? "text-right" : "flex-1",
        draggable && "cursor-grab active:cursor-grabbing",
        tooltip && !draggable && "cursor-pointer"
      )}
    >
      {label}
    </span>
  );
  if (!tooltip) {
    return labelNode;
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>{labelNode}</TooltipTrigger>
      <TooltipContent className="max-w-[232px] text-left" sideOffset={8}>
        {tooltip}
      </TooltipContent>
    </Tooltip>
  );
}

export function HeaderActionsMenu({
  actions,
  alignEnd,
  columnId,
  controlName,
  draggable,
  filterable = false,
  groupable = false,
  label,
  movable = false,
  onSort,
  sortable = true,
  sortBy,
  sortDir,
  tooltip,
}: {
  actions: TableGridHeaderV2Actions;
  alignEnd?: boolean;
  columnId: string;
  controlName: string;
  draggable?: boolean;
  filterable?: boolean;
  groupable?: boolean;
  label: string;
  movable?: boolean;
  onSort: (column: string, direction: SortDirection) => void;
  sortable?: boolean;
  sortBy: string | null;
  sortDir: SortDirection;
  tooltip?: string;
}) {
  const reportFilterOpen = useFilterOpenReport(
    actions.onFilterOpenChange,
    columnId
  );
  const filterContent = actions.getFilterContent?.(columnId);
  const showsFilterSubmenu = filterable && Boolean(filterContent);
  const showsFilterItem =
    filterable && !actions.getFilterContent && Boolean(actions.onFilter);
  const showsGroupItem = groupable && Boolean(actions.onGroup);
  const filterHandedOff = useRef(false);
  const showsItemsBeforeMove =
    sortable || showsFilterSubmenu || showsFilterItem || showsGroupItem;
  return (
    <div
      className={cn(
        "group/menu flex min-w-0 items-center gap-1",
        alignEnd ? "justify-end" : "flex-1"
      )}
    >
      {alignEnd ? null : (
        <HeaderLabel
          alignEnd={alignEnd}
          draggable={draggable}
          label={label}
          tooltip={tooltip}
        />
      )}
      {sortBy === columnId ? (
        <SortIndicator
          className="size-3 shrink-0"
          direction={sortDir}
          isActive
        />
      ) : null}
      <DropdownMenu
        onOpenChange={(open) => {
          if (!open) {
            reportFilterOpen(false);
          }
        }}
      >
        <DropdownMenuTrigger asChild>
          <button
            aria-label={`${controlName} column options`}
            className={cn(
              "flex size-5 shrink-0 items-center justify-center rounded-[5px] text-muted-foreground opacity-0 transition-[opacity,background,color] duration-100 hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover/header:opacity-100 data-[state=open]:bg-muted data-[state=open]:text-foreground data-[state=open]:opacity-100",
              alignEnd ? null : "ml-auto"
            )}
            data-no-column-drag
            draggable={false}
            type="button"
          >
            <ChevronDownIcon className="size-3.5" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="w-[245px] rounded-lg shadow-[0_12px_32px_oklch(0.15_0_0/0.10),0_2px_6px_oklch(0.15_0_0/0.04)]"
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
                className="rounded-md px-3 py-[7px] text-[13px]"
                onSelect={() => onSort(columnId, "asc")}
              >
                <ArrowUpIcon />
                Sort ascending
              </DropdownMenuItem>
              <DropdownMenuItem
                className="rounded-md px-3 py-[7px] text-[13px]"
                onSelect={() => onSort(columnId, "desc")}
              >
                <ArrowDownIcon />
                Sort descending
              </DropdownMenuItem>
            </>
          ) : null}
          {showsFilterSubmenu ? (
            <DropdownMenuSub
              onOpenChange={reportFilterOpen}
            >
              <DropdownMenuSubTrigger className="rounded-md px-3 py-[7px] text-[13px]">
                <FilterIcon />
                Filter
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-60">
                {filterContent}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : showsFilterItem ? (
            <DropdownMenuItem
              className="rounded-md px-3 py-[7px] text-[13px]"
              onSelect={() => {
                filterHandedOff.current = true;
                actions.onFilter?.(columnId);
              }}
            >
              <FilterIcon />
              Filter
            </DropdownMenuItem>
          ) : null}
          {showsGroupItem ? (
            <DropdownMenuItem
              className="rounded-md px-3 py-[7px] text-[13px]"
              onSelect={() => actions.onGroup?.(columnId)}
            >
              <Rows3Icon />
              Group
            </DropdownMenuItem>
          ) : null}
          {movable ? (
            <>
              {showsItemsBeforeMove ? <DropdownMenuSeparator /> : null}
              <DropdownMenuSub>
                <DropdownMenuSubTrigger className="rounded-md px-3 py-[7px] text-[13px]">
                  <ArrowLeftRightIcon />
                  Move column
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-44">
                  <DropdownMenuItem
                    onSelect={() => actions.onMove?.(columnId, "start")}
                  >
                    Move to start
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => actions.onMove?.(columnId, "left")}
                  >
                    Move left
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => actions.onMove?.(columnId, "right")}
                  >
                    Move right
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => actions.onMove?.(columnId, "end")}
                  >
                    Move to end
                  </DropdownMenuItem>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {alignEnd ? (
        <HeaderLabel
          alignEnd={alignEnd}
          draggable={draggable}
          label={label}
          tooltip={tooltip}
        />
      ) : null}
    </div>
  );
}

function useFilterOpenReport(
  onFilterOpenChange: TableGridHeaderV2Actions["onFilterOpenChange"],
  columnId: string
): (open: boolean) => void {
  const reported = useRef(false);
  const latest = useRef({ columnId, onFilterOpenChange });
  latest.current = { columnId, onFilterOpenChange };
  useEffect(
    () => () => {
      if (reported.current) {
        reported.current = false;
        latest.current.onFilterOpenChange?.(latest.current.columnId, false);
      }
    },
    []
  );
  return (open) => {
    if (reported.current === open) {
      return;
    }
    reported.current = open;
    latest.current.onFilterOpenChange?.(latest.current.columnId, open);
  };
}
