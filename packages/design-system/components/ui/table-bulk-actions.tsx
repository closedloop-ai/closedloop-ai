"use client";

import { cn } from "@closedloop-ai/design-system/lib/utils";
import { useIsomorphicLayoutEffect } from "@closedloop-ai/design-system/hooks/use-isomorphic-layout-effect";
import { PlusIcon } from "lucide-react";
import { Fragment, type ReactNode, useCallback, useRef, useState } from "react";
import { Input } from "./input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";
import {
  TABLE_BULK_ACTION_BUTTON_CLASS_NAME,
  TableBulkActionButton,
} from "./table-bulk-action-bar";










export type TableBulkSelectionControls = {
  clear: () => void;
  /** Identifies the selection an in-flight action is allowed to settle. */
  getGeneration?: () => number;

  reportResult?: (result: TableBulkActionResult) => void;
  retain: (rowIds: readonly string[]) => void;
};

export type TableBulkActionContext = {
  rowIds: readonly string[];
  selection: TableBulkSelectionControls;

  selectOption: (option: TableBulkActionOption) => Promise<boolean>;
};

export type TableBulkActionOption = {

  content?: ReactNode;
  id: string;

  value?: string | boolean | null;
  label: string;
};






export type TableBulkPickerSearch = {
  label: string;
  placeholder: string;
};





export const TableBulkActionUndo = {
  Supported: "supported",

  Unsupported: "unsupported",

  NotImplemented: "not_implemented",
} as const;
export type TableBulkActionUndo =
  (typeof TableBulkActionUndo)[keyof typeof TableBulkActionUndo];

type TableBulkActionBase = {

  canRetrySelection?: (
    rowIds: readonly string[],
    selection?: TableBulkSelectionControls
  ) => boolean;

  onLifecycle?: (event: TableBulkActionLifecycleEvent) => void;
  icon: ReactNode;
  id: string;





  isPending?: boolean;

  label: string;
  undo: TableBulkActionUndo;




  render?: (context: TableBulkActionContext) => ReactNode;





  railRender?: (context: TableBulkActionContext) => ReactNode;
};

export type TableBulkCommandDescriptor = TableBulkActionBase & {
  kind: "command";
  onSelect: (
    rowIds: readonly string[],
    selection: TableBulkSelectionControls
  ) => void;
  pressed?: boolean;
};

export type TableBulkPickerDescriptor = TableBulkActionBase & {
  createOptionLabel?: (query: string) => string;
  emptyLabel: string;
  kind: "picker";






  onCreateOption?: (
    query: string,
    rowIds: readonly string[],
    selection: TableBulkSelectionControls
  ) => Promise<boolean> | boolean;

  onSelect: (
    rowIds: readonly string[],
    option: TableBulkActionOption,
    selection: TableBulkSelectionControls
  ) => Promise<boolean> | boolean;
  options: readonly TableBulkActionOption[];

  search?: TableBulkPickerSearch;
};










export type TableBulkActionDescriptor =
  | TableBulkCommandDescriptor
  | TableBulkPickerDescriptor;









export function TableBulkActions({
  actions,
  chrome = TableBulkActionChrome.Rail,
  rowIds,
  selection: providedSelection,
}: {
  actions: readonly TableBulkActionDescriptor[];

  chrome?: TableBulkActionChrome;
  rowIds: readonly string[];
  selection: TableBulkSelectionControls;
}) {
  const selection = useTableBulkSelectionControls(rowIds, providedSelection);
  return (
    <>
      {actions.map((action) => {
        const custom =
          chrome === TableBulkActionChrome.Labeled
            ? (action.render ?? action.railRender)
            : action.railRender;
        return (
          <Fragment key={action.id}>
            {custom
              ? custom({
                  rowIds,
                  selection,
                  selectOption: (option) =>
                    Promise.resolve(
                      action.kind === "picker"
                        ? action.onSelect(rowIds, option, selection)
                        : false
                    ),
                })
              : renderRailBulkAction(action, rowIds, selection)}
          </Fragment>
        );
      })}
    </>
  );
}


export function useTableBulkSelectionControls(
  rowIds: readonly string[],
  selection: TableBulkSelectionControls
): TableBulkSelectionControls {
  const key = bulkSelectionKey(rowIds);
  const lifetime = useRef<{ key: string; generation: number; retainedKey?: string }>({
    key,
    generation: 0,
  });
  const ownerGetter = useRef(selection.getGeneration);
  const ownerGeneration = useRef<number | undefined>(undefined);
  ownerGetter.current = selection.getGeneration;
  if (lifetime.current.key !== key) {
    const { generation, retainedKey } = lifetime.current;
    lifetime.current = { key, generation: retainedKey === key ? generation : generation + 1 };
  }
  useIsomorphicLayoutEffect(() => () => {
    lifetime.current.generation += 1;
  }, []);
  const getGeneration = useCallback(() => {
    const currentOwner = ownerGetter.current?.();
    if (ownerGeneration.current !== currentOwner) {
      ownerGeneration.current = currentOwner;
      lifetime.current.generation += 1;
    }
    return lifetime.current.generation;
  }, []);
  const retain = (retainedIds: readonly string[]) => {
    const retainedKey = bulkSelectionKey(retainedIds);
    if (retainedKey !== lifetime.current.key) {
      // Invalidate competing actions now. The retaining caller can capture
      // the new generation before the matching rows make it through React.
      lifetime.current.generation += 1;
      lifetime.current.retainedKey = retainedKey;
    }
    selection.retain(retainedIds);
  };
  return { ...selection, getGeneration, retain };
}

function renderRailBulkAction(
  action: TableBulkActionDescriptor,
  rowIds: readonly string[],
  selection: TableBulkSelectionControls
): ReactNode {
  if (action.kind === "command") {
    return (
      <TableBulkActionButton
        disabled={action.isPending}
        label={action.label}
        onClick={() => action.onSelect(rowIds, selection)}
        pressed={action.pressed}
      >
        {action.icon}
      </TableBulkActionButton>
    );
  }
  return (
    <TableBulkActionPicker
      action={action}
      rowIds={rowIds}
      selection={selection}
    />
  );
}

function TableBulkActionPicker({
  action,
  rowIds,
  selection,
}: {
  action: TableBulkPickerDescriptor;
  rowIds: readonly string[];
  selection: TableBulkSelectionControls;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLowerCase();
  const matchingOptions = action.options.filter((option) =>
    option.label.toLowerCase().includes(normalizedQuery)
  );
  const canCreate = canCreateBulkOption(action, normalizedQuery);

  const settle = (applied: boolean) => {
    if (!applied) {
      return;
    }
    setOpen(false);
    setQuery("");
  };
  const choose = (option: TableBulkActionOption) => {
    settleWhenApplied(action.onSelect(rowIds, option, selection), settle);
  };
  const create = () => {
    settleWhenApplied(
      action.onCreateOption?.(query.trim(), rowIds, selection) ?? false,
      settle
    );
  };

  return (
    <Popover
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) {
          setQuery("");
        }
      }}
      open={open}
    >
      <Tooltip>
        <PopoverTrigger asChild>
          <TooltipTrigger asChild>
            <button
              aria-label={action.label}
              className={TABLE_BULK_ACTION_BUTTON_CLASS_NAME}
              disabled={action.isPending}
              type="button"
            >
              {action.icon}
            </button>
          </TooltipTrigger>
        </PopoverTrigger>
        <TooltipContent>{action.label}</TooltipContent>
      </Tooltip>
      <PopoverContent
        align="center"
        className="w-64 p-2"
        data-preserve-artifact-selection=""
      >
        {action.search ? (
          <Input
            aria-label={action.search.label}
            className="h-8"
            onChange={(event) => setQuery(event.target.value)}
            placeholder={action.search.placeholder}
            value={query}
          />
        ) : null}
        <div
          className={cn("max-h-56 overflow-y-auto", action.search && "mt-2")}
        >
          {matchingOptions.map((option) => (
            <button
              aria-label={option.label}
              className="group flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted"
              key={option.id}
              onClick={() => choose(option)}
              type="button"
            >
              {option.content ?? option.label}
            </button>
          ))}
          {canCreate ? (
            <button
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted"
              onClick={create}
              type="button"
            >
              <PlusIcon className="size-4" />
              {action.createOptionLabel?.(query.trim())}
            </button>
          ) : null}
          {matchingOptions.length === 0 && !canCreate ? (
            <p className="px-2 py-3 text-muted-foreground text-sm">
              {action.emptyLabel}
            </p>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function canCreateBulkOption(
  action: TableBulkPickerDescriptor,
  normalizedQuery: string
): boolean {


  if (
    !(action.onCreateOption && action.createOptionLabel) ||
    normalizedQuery.length === 0
  ) {
    return false;
  }
  return !action.options.some(
    (option) => option.label.toLowerCase() === normalizedQuery
  );
}

function settleWhenApplied(
  result: Promise<boolean> | boolean,
  settle: (applied: boolean) => void
) {
  Promise.resolve(result).then(settle, () => settle(false));
}


export const TableBulkActionLifecycle = {
  Selection: "selection",
  Dispose: "dispose",
} as const;

export type TableBulkActionLifecycleEvent = {
  kind: (typeof TableBulkActionLifecycle)[keyof typeof TableBulkActionLifecycle];
  rowIds: readonly string[];
  selection: TableBulkSelectionControls;
};


export type TableBulkActionResult = {
  appliedIds: readonly string[];
  failedIds: readonly string[];
};






export function TableBulkActionMenu({
  disabled,
  icon,
  label,
  options,
  selectOption,
}: {
  disabled?: boolean;
  icon: ReactNode;
  label: string;
  options: readonly TableBulkActionOption[];
  selectOption: (option: TableBulkActionOption) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const submitting = useRef(false);
  const choose = async (option: TableBulkActionOption) => {
    if (submitting.current) {
      return;
    }
    submitting.current = true;
    setPending(true);
    try {
      if (await selectOption(option)) {
        setOpen(false);
      }
    } finally {
      submitting.current = false;
      setPending(false);
    }
  };
  return (
    <DropdownMenu onOpenChange={setOpen} open={open}>
      <Tooltip>
        <DropdownMenuTrigger asChild>
          <TooltipTrigger asChild>
            <button
              aria-label={label}
              className={TABLE_BULK_ACTION_BUTTON_CLASS_NAME}
              disabled={disabled}
              type="button"
            >
              {icon}
            </button>
          </TooltipTrigger>
        </DropdownMenuTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="center" data-preserve-artifact-selection="">
        {options.map((option) => (
          <DropdownMenuItem
            className="group"
            disabled={pending}
            key={option.id}
            onSelect={(event) => {
              event.preventDefault();
              choose(option);
            }}
          >
            {option.content ?? option.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}





export const TableBulkActionChrome = {
  Labeled: "labeled",
  Rail: "rail",
} as const;
export type TableBulkActionChrome =
  (typeof TableBulkActionChrome)[keyof typeof TableBulkActionChrome];

function bulkSelectionKey(rowIds: readonly string[]): string {
  return JSON.stringify([...rowIds].sort());
}
