"use client";

import { ScrollFadeTrack } from "@repo/app/shared/components/scroll-fade-track";
import { Input } from "@repo/design-system/components/ui/input";
import { SearchIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { ActiveFiltersBar } from "./active-filters-bar";
import { FilterPopover } from "./filter-popover";
import { TableViewMenu } from "./table-view-menu";

type DocumentTableToolbarProps = {
  search?: { filterText: string; onFilterTextChange: (value: string) => void };
  leadingContent?: ReactNode;
  filterPopoverProps?: ComponentProps<typeof FilterPopover>;
  tableViewMenuProps: ComponentProps<typeof TableViewMenu>;
  activeFiltersBarProps?: ComponentProps<typeof ActiveFiltersBar>;
  searchPlaceholder?: string;
  searchLabel?: string;
};

const DEFAULT_SEARCH_PLACEHOLDER = "Filter items...";
const DEFAULT_SEARCH_LABEL = "Filter items";

export function DocumentTableToolbar({
  search,
  leadingContent,
  filterPopoverProps,
  tableViewMenuProps,
  activeFiltersBarProps,
  searchPlaceholder,
  searchLabel,
}: DocumentTableToolbarProps) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <ScrollFadeTrack>{leadingContent}</ScrollFadeTrack>
        <div className="flex w-full min-w-0 items-center justify-end gap-2 sm:w-auto sm:flex-1">
          {search ? (
            <div className="relative min-w-0 flex-1 sm:min-w-[200px] sm:max-w-[350px] sm:flex-initial">
              <div className="pointer-events-none absolute inset-y-0 left-3 flex items-center">
                <SearchIcon className="h-4 w-4 text-muted-foreground" />
              </div>
              <Input
                aria-label={searchLabel ?? DEFAULT_SEARCH_LABEL}
                className="h-8 pl-9 shadow-none"
                onChange={(event) =>
                  search.onFilterTextChange(event.target.value)
                }
                placeholder={searchPlaceholder ?? DEFAULT_SEARCH_PLACEHOLDER}
                value={search.filterText}
              />
            </div>
          ) : null}
          {filterPopoverProps ? (
            <FilterPopover {...filterPopoverProps} />
          ) : null}
          <TableViewMenu {...tableViewMenuProps} />
        </div>
      </div>
      {activeFiltersBarProps &&
      (activeFiltersBarProps.filtersReturn.isAnyFilterActive ||
        activeFiltersBarProps.extraChips) ? (
        <ActiveFiltersBar {...activeFiltersBarProps} />
      ) : null}
    </>
  );
}
