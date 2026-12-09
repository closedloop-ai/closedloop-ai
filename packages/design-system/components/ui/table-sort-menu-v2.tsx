"use client";


import { Button } from "@closedloop-ai/design-system/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@closedloop-ai/design-system/components/ui/dropdown-menu";
import { Popover } from "@closedloop-ai/design-system/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@closedloop-ai/design-system/components/ui/select";
import type { SortDirection } from "@closedloop-ai/design-system/components/ui/sortable-column-header";
import {
  GripVerticalIcon,
  PlusIcon,
  SortAscIcon,
  XIcon,
} from "lucide-react";
import { type KeyboardEvent, type Ref, useEffect, useRef, useState } from "react";
import {
  appendTableSort,
  moveTableSort,
  removeTableSort,
  replaceTableSortField,
  resolveFieldLabel,
  setTableSortDirection,
  type TableFieldOption,
  type TableSortRule,
} from "./table-toolbar-model";
import {
  TableToolbarPopoverContent,
  TableToolbarPopoverTrigger,
} from "./table-toolbar-popover";

const SORT_ASCENDING: SortDirection = "asc";
const SORT_DESCENDING: SortDirection = "desc";

const SORT_RULE_DRAG_DATA_TYPE = "text/table-sort-rule";

export function TableSortMenu({
  align = "start",
  clearable = true,
  maxSortRules,
  onClear,
  onSort,
  onSortsChange,
  options,
  sortBy,
  sortDirection = "asc",
  sorts,
}: {
  align?: "start" | "center" | "end";
  clearable?: boolean;
  maxSortRules?: number;
  onClear: () => void;
  onSort?: (fieldId: string, direction: SortDirection) => void;
  onSortsChange?: (sorts: readonly TableSortRule[]) => void;
  options: readonly TableFieldOption[];
  sortBy: string | null;
  sortDirection?: SortDirection;
  sorts?: readonly TableSortRule[];
}) {
  const [open, setOpen] = useState(false);
  const firstFieldRef = useRef<HTMLButtonElement>(null);
  const fieldRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const focusAfterRemove = useRef<number | null>(null);
  const firstListItemRef = useRef<HTMLButtonElement>(null);
  const activeSorts =
    sorts ??
    (sortBy === null ? [] : [{ direction: sortDirection, fieldId: sortBy }]);
  const isActive = activeSorts.length > 0;
  const activeLabel = activeSorts
    .map((sort) => resolveFieldLabel(options, sort.fieldId, sort.fieldId))
    .join(", then ");
  const availableOptions = options.filter(
    (option) => !activeSorts.some((sort) => sort.fieldId === option.id)
  );
  const atSortCap =
    maxSortRules !== undefined && activeSorts.length >= maxSortRules;
  const canAddSort =
    onSortsChange !== undefined && !atSortCap && availableOptions.length > 0;

  const wasActive = useRef(isActive);
  useEffect(() => {
    const target = focusAfterRemove.current;
    if (target === null || !isActive) {
      return;
    }
    focusAfterRemove.current = null;
    fieldRefs.current[Math.min(target, activeSorts.length - 1)]?.focus();
  });
  useEffect(() => {
    if (open && isActive !== wasActive.current) {
      (isActive ? firstFieldRef : firstListItemRef).current?.focus();
    }
    wasActive.current = isActive;
  }, [isActive, open]);

  const writeSorts = (next: readonly TableSortRule[]) => {
    const [first] = next;
    if (!first) {
      onClear();
      return;
    }
    if (onSortsChange) {
      onSortsChange(next);
      return;
    }
    onSort?.(first.fieldId, first.direction);
  };
  const pickFirstField = (fieldId: string) => {
    if (onSortsChange) {
      onSortsChange(appendTableSort(activeSorts, fieldId, sortDirection));
      return;
    }
    onSort?.(fieldId, sortDirection);
  };

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <TableToolbarPopoverTrigger
        active={isActive}
        aria-label={isActive ? `Sorted by ${activeLabel}` : undefined}
        clearLabel="Clear sort"
        count={isActive ? activeSorts.length : 0}
        icon={<SortAscIcon />}
        onClear={clearable ? onClear : undefined}
      >
        Sort
      </TableToolbarPopoverTrigger>
      <TableToolbarPopoverContent
        align={align}
        className={isActive ? undefined : "w-64 space-y-0 p-1"}
        onClear={isActive && clearable ? onClear : undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (isActive ? firstFieldRef : firstListItemRef).current?.focus();
        }}
        showHeader={isActive}
        title={isActive ? "Applied sorts" : "Sort by"}
      >
        {isActive ? (
          <>
            <div className="space-y-3">
              {activeSorts.map((sort, index) => (
                <SortRuleRow
                  fieldRef={(element) => {
                    fieldRefs.current[index] = element;
                    if (index === 0) {
                      firstFieldRef.current = element;
                    }
                  }}
                  index={index}
                  key={index}
                  onDirectionChange={(direction) =>
                    writeSorts(
                      setTableSortDirection(activeSorts, sort.fieldId, direction)
                    )
                  }
                  onFieldChange={(fieldId) =>
                    writeSorts(
                      replaceTableSortField(
                        activeSorts,
                        index,
                        fieldId,
                        sortDirection
                      )
                    )
                  }
                  onMove={(from) =>
                    writeSorts(moveTableSort(activeSorts, from, index))
                  }
                  onRemove={
                    clearable
                      ? () => {
                          focusAfterRemove.current = Math.max(index - 1, 0);
                          writeSorts(removeTableSort(activeSorts, sort.fieldId));
                        }
                      : undefined
                  }
                  options={options.filter(
                    (option) =>
                      option.id === sort.fieldId ||
                      !activeSorts.some((other) => other.fieldId === option.id)
                  )}
                  reorderable={activeSorts.length > 1}
                  rule={sort}
                />
              ))}
            </div>
            {canAddSort ? (
              <AddSortPicker
                onSelect={(fieldId) =>
                  writeSorts(
                    appendTableSort(activeSorts, fieldId, sortDirection)
                  )
                }
                options={availableOptions}
              />
            ) : null}
          </>
        ) : (
          <SortFieldList
            firstItemRef={firstListItemRef}
            onSelect={pickFirstField}
            options={options}
          />
        )}
      </TableToolbarPopoverContent>
    </Popover>
  );
}

function SortFieldList({
  firstItemRef,
  onSelect,
  options,
}: {
  firstItemRef: Ref<HTMLButtonElement>;
  onSelect: (fieldId: string) => void;
  options: readonly TableFieldOption[];
}) {
  const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>(
        '[role="menuitem"]'
      )
    );
    const current = items.findIndex((item) => item === event.target);
    const target = nextMenuIndex(event.key, current, items.length);
    if (target === null) {
      return;
    }
    event.preventDefault();
    items[target]?.focus();
  };
  return (
    <div aria-label="Sort by" onKeyDown={moveFocus} role="menu">
      {options.map((option, index) => (
        <button
          className="flex w-full cursor-default items-center rounded-sm px-2 py-1.5 text-left text-sm outline-hidden hover:bg-accent focus-visible:bg-accent"
          key={option.id}
          onClick={() => onSelect(option.id)}
          ref={index === 0 ? firstItemRef : undefined}
          role="menuitem"
          tabIndex={index === 0 ? 0 : -1}
          type="button"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function AddSortPicker({
  onSelect,
  options,
}: {
  onSelect: (fieldId: string) => void;
  options: readonly TableFieldOption[];
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button className="justify-start" size="sm" variant="ghost">
          <PlusIcon /> Add sort
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {options.map((option) => (
          <DropdownMenuItem
            key={option.id}
            onSelect={() => onSelect(option.id)}
          >
            {option.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SortRuleRow({
  fieldRef,
  index,
  onDirectionChange,
  onFieldChange,
  onMove,
  onRemove,
  options,
  reorderable,
  rule,
}: {
  fieldRef?: Ref<HTMLButtonElement>;
  index: number;
  onDirectionChange: (direction: SortDirection) => void;
  onFieldChange: (fieldId: string) => void;
  onMove: (from: number) => void;
  onRemove?: () => void;
  options: readonly TableFieldOption[];
  reorderable: boolean;
  rule: TableSortRule;
}) {
  const position = index + 1;
  return (
    <div
      className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2"
      data-sort-rule-index={index}
      draggable={reorderable}
      onDragOver={(event) => event.preventDefault()}
      onDragStart={(event) => {
        event.dataTransfer.setData(SORT_RULE_DRAG_DATA_TYPE, String(index));
        event.dataTransfer.effectAllowed = "move";
      }}
      onDrop={(event) => {
        event.preventDefault();
        const payload = event.dataTransfer.getData(SORT_RULE_DRAG_DATA_TYPE);
        if (payload === "") {
          return;
        }
        const from = Number(payload);
        if (Number.isInteger(from) && from !== index) {
          onMove(from);
        }
      }}
    >
      {reorderable ? (
        <GripVerticalIcon className="size-4 cursor-grab text-muted-foreground" />
      ) : (
        <span aria-hidden className="size-4" />
      )}
      <Select onValueChange={onFieldChange} value={rule.fieldId}>
        <SelectTrigger
          aria-label={`Sort ${position} field`}
          className="w-full"
          ref={fieldRef}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.id} value={option.id}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        onValueChange={(next) =>
          onDirectionChange(next === SORT_DESCENDING ? SORT_DESCENDING : SORT_ASCENDING)
        }
        value={rule.direction}
      >
        <SelectTrigger
          aria-label={`Sort ${position} direction`}
          className="w-full"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={SORT_ASCENDING}>Ascending</SelectItem>
          <SelectItem value={SORT_DESCENDING}>Descending</SelectItem>
        </SelectContent>
      </Select>
      {onRemove ? (
        <Button
          aria-label="Remove sort"
          onClick={onRemove}
          size="icon-sm"
          variant="ghost"
        >
          <XIcon />
        </Button>
      ) : (
        <span aria-hidden className="size-8" />
      )}
    </div>
  );
}

function nextMenuIndex(
  key: string,
  current: number,
  length: number
): number | null {
  if (length === 0) {
    return null;
  }
  switch (key) {
    case "ArrowDown":
      return current < 0 ? 0 : (current + 1) % length;
    case "ArrowUp":
      return current <= 0 ? length - 1 : current - 1;
    case "Home":
      return 0;
    case "End":
      return length - 1;
    default:
      return null;
  }
}
