"use client";

import { CheckIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import { CHIP_FOCUS_RING_CLASS, Chip } from "./chip";
import { Command, CommandInput, CommandItem, CommandList } from "./command";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./dropdown-menu";
import { GridEmptyValue } from "./grid-table-card";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import {
  CellOverflow,
  useMeasuredCellItems,
} from "./table-cell-list-primitives";
import { sameOrderedValues, useCommitLedger } from "./use-commit-ledger";
import { useSerializedCommit } from "./use-serialized-commit";

export function InlineSelectCell({
  value,
  options,
  onCommit,
  label,
  readOnly = false,
  primaryEditor = false,
  valueContent,
  valueLabel,
  clearLabel,
  className,
}: Readonly<InlineSelectCellProps>) {
  const [shown, setShown] = useState(value);
  const ledger = useCommitLedger(value);
  const dispatch = useSerializedCommit(onCommit);

  useEffect(() => {
    ledger.reset(value);
    setShown(value);
  }, [value, ledger]);

  const displayed = displayOptions([shown], options);
  const selected = displayed.at(0) ?? null;
  const atCommitted = shown === value;
  const shownContent =
    (atCommitted ? valueContent : undefined) ??
    (selected ? <OptionContent option={selected} /> : null);
  const shownName =
    (atCommitted ? valueLabel : undefined) ?? selected?.label ?? "";

  const commit = (next: string) => {
    if (next === ledger.current()) {
      return;
    }
    setShown(next);
    ledger.submit(next, dispatch, setShown);
  };

  if (readOnly) {
    if (!shownName) {
      return <GridEmptyValue title={`No ${label}`} />;
    }
    return (
      <span className={cn("flex min-w-0 items-center gap-2", className)}>
        {shownContent}
      </span>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          aria-label={
            shownName ? `Edit ${label}, currently ${shownName}` : `Set ${label}`
          }
          className={cn(TRIGGER_CLASS, className)}
          data-grid-primary-editor={primaryEditor ? "" : undefined}
          type="button"
        >
          {shownContent ?? <GridEmptyValue title={`Set ${label}`} />}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52">
        <DropdownMenuRadioGroup onValueChange={commit} value={shown}>
          {options.map((option) => (
            <DropdownMenuRadioItem
              className={MENU_ITEM_CLASS}
              key={option.value}
              value={option.value}
            >
              <OptionContent option={option} />
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {clearLabel === undefined ? null : (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => commit("")}>
              {clearLabel}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function InlineMultiSelectCell({
  values,
  options,
  onCommit,
  label,
  readOnly = false,
  primaryEditor = false,
  valueContent,
  valueLabel,
  search,
  className,
}: Readonly<InlineMultiSelectCellProps>) {
  const [shown, setShown] = useState<readonly string[]>(values);
  const ledger = useCommitLedger<readonly string[]>(values, sameOrderedValues);
  const dispatch = useSerializedCommit(onCommit);
  const committedKey = JSON.stringify(values);
  const [seenKey, setSeenKey] = useState(committedKey);
  if (seenKey !== committedKey) {
    setSeenKey(committedKey);
    ledger.reset(values);
    setShown(ledger.current());
  }

  const displayed = displayOptions(shown, options);
  const fit = useMeasuredCellItems(
    displayed.map((option) => option.value),
    true
  );
  const atCommitted = JSON.stringify(shown) === committedKey;
  const callerContent = atCommitted ? valueContent : undefined;
  const shownName =
    (atCommitted ? valueLabel : undefined) ??
    displayed.map((option) => option.label).join(", ");

  const toggle = (value: string) => {
    const current = ledger.current();
    const next = current.includes(value)
      ? current.filter((candidate) => candidate !== value)
      : [...current, value];
    setShown(next);
    ledger.submit(next, dispatch, setShown);
  };

  if (readOnly) {
    if (!shownName) {
      return <GridEmptyValue title={`No ${label}`} />;
    }
    if (callerContent) {
      return (
        <span className={cn("flex min-w-0 items-center gap-1", className)}>
          {callerContent}
        </span>
      );
    }
    return (
      <SelectedOptions className={className} fit={fit} options={displayed} />
    );
  }

  const trigger = (
    <button
      aria-label={
        shownName ? `Edit ${label}, currently ${shownName}` : `Set ${label}`
      }
      className={cn(TRIGGER_CLASS, className)}
      data-grid-primary-editor={primaryEditor ? "" : undefined}
      type="button"
    >
      {callerContent ??
        (displayed.length > 0 ? (
          <SelectedOptions fit={fit} options={displayed} />
        ) : (
          <GridEmptyValue title={`Set ${label}`} />
        ))}
    </button>
  );

  if (search) {
    return (
      <SearchablePicker
        onToggle={toggle}
        options={options}
        search={search}
        selected={shown}
        trigger={trigger}
      />
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52">
        {options.map((option) => (
          <DropdownMenuCheckboxItem
            checked={shown.includes(option.value)}
            className={MENU_ITEM_CLASS}
            key={option.value}
            onCheckedChange={() => toggle(option.value)}
            onSelect={(event) => event.preventDefault()}
          >
            <OptionContent option={option} />
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export type InlineSelectOption = {
  value: string;
  label: string;
  adornment?: ReactNode;
  chipClassName?: string;
};

export type InlineSelectCellProps = {
  value: string;
  options: readonly InlineSelectOption[];
  onCommit: (next: string) => Promise<unknown> | void;
  label: string;
  readOnly?: boolean;
  primaryEditor?: boolean;
  valueContent?: ReactNode;
  valueLabel?: string;
  clearLabel?: string;
  className?: string;
};

export type InlineMultiSelectCellProps = {
  values: readonly string[];
  options: readonly InlineSelectOption[];
  onCommit: (next: readonly string[]) => Promise<unknown> | void;
  label: string;
  readOnly?: boolean;
  primaryEditor?: boolean;
  valueContent?: ReactNode;
  valueLabel?: string;
  search?: InlineSelectSearch;
  className?: string;
};

export type InlineSelectSearch = {
  label: string;
  placeholder: string;
  emptyMessage: string;
};

export const INLINE_CELL_TRIGGER_CLASS = cn(
  "flex h-7 w-full min-w-0 items-center overflow-hidden rounded-md px-1.5 text-left text-sm hover:bg-muted",
  CHIP_FOCUS_RING_CLASS
);

const TRIGGER_CLASS = cn(INLINE_CELL_TRIGGER_CLASS, "gap-2");

function matchingOptions(
  options: readonly InlineSelectOption[],
  query: string
): readonly InlineSelectOption[] {
  const normalized = query.trim().toLowerCase();
  if (normalized === "") {
    return options;
  }
  return options.filter((option) =>
    option.label.toLowerCase().includes(normalized)
  );
}

const MENU_ITEM_CLASS = "flex items-center gap-2";

function OptionContent({ option }: { option: InlineSelectOption }) {
  if (option.chipClassName) {
    return (
      <>
        {option.adornment}
        <Chip className={option.chipClassName} variant="outline">
          {option.label}
        </Chip>
      </>
    );
  }
  return (
    <>
      {option.adornment}
      <span className="truncate">{option.label}</span>
    </>
  );
}

function SelectedOptions({
  className,
  fit,
  options,
}: {
  className?: string;
  fit: ReturnType<typeof useMeasuredCellItems>;
  options: readonly InlineSelectOption[];
}) {
  const visible = options.slice(0, fit.visibleCount);
  const hidden = options.slice(fit.visibleCount);
  return (
    <span
      className={cn(
        "relative flex w-full min-w-0 items-center gap-1 overflow-hidden",
        className
      )}
      ref={fit.containerRef}
    >
      {visible.map((option) => (
        <OptionItem key={option.value} option={option} />
      ))}
      <CellOverflow labels={hidden.map((option) => option.label)} />
      <span
        aria-hidden
        className="pointer-events-none absolute flex items-center gap-1 opacity-0"
      >
        {options.map((option, index) => (
          <OptionItem
            key={option.value}
            measureRef={(element) => {
              fit.measurementRefs.current[index] = element;
            }}
            option={option}
          />
        ))}
      </span>
    </span>
  );
}

function OptionItem({
  measureRef,
  option,
}: {
  measureRef?: (element: HTMLSpanElement | null) => void;
  option: InlineSelectOption;
}) {
  return (
    <span className="flex shrink-0 items-center gap-2" ref={measureRef}>
      <OptionContent option={option} />
    </span>
  );
}

function displayOptions(
  values: readonly string[],
  options: readonly InlineSelectOption[]
): readonly InlineSelectOption[] {
  const byValue = new Map(options.map((option) => [option.value, option]));
  const displayed: InlineSelectOption[] = [];
  for (const value of values) {
    if (value === "") {
      continue;
    }
    const option = byValue.get(value);
    displayed.push(option ?? unknownOption(value));
  }
  return displayed;
}

function unknownOption(value: string): InlineSelectOption {
  return {
    value,
    label: `${value} (unknown)`,
    chipClassName: UNKNOWN_CHIP_CLASS,
  };
}

const UNKNOWN_CHIP_CLASS = "border-dashed text-muted-foreground";

export function InlinePickerContent({
  children,
  header,
  onQueryChange,
  query,
  search,
}: Readonly<{
  children: ReactNode;
  header?: ReactNode;
  onQueryChange: (query: string) => void;
  query: string;
  search: { label: string; placeholder: string };
}>) {
  const searchRef = useRef<HTMLInputElement>(null);
  return (
    <PopoverContent
      align="start"
      className="w-80 overflow-hidden p-0"
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        searchRef.current?.focus();
      }}
    >
      <Command label={search.label} shouldFilter={false}>
        {header}
        <CommandInput
          onValueChange={onQueryChange}
          placeholder={search.placeholder}
          ref={searchRef}
          value={query}
        />
        {children}
      </Command>
    </PopoverContent>
  );
}

export function InlinePickerOption({
  children,
  onSelect,
  selected,
  value,
}: Readonly<{
  children: ReactNode;
  onSelect: () => void;
  selected: boolean;
  value: string;
}>) {
  return (
    <CommandItem aria-checked={selected} onSelect={onSelect} value={value}>
      {children}
      {selected ? <CheckIcon aria-hidden className="ml-auto" /> : null}
    </CommandItem>
  );
}

export function InlinePickerMessage({ children }: { children: ReactNode }) {
  return (
    <div className="px-3 py-6 text-center text-muted-foreground text-sm">
      {children}
    </div>
  );
}

function SearchablePicker({
  onToggle,
  options,
  search,
  selected,
  trigger,
}: {
  onToggle: (value: string) => void;
  options: readonly InlineSelectOption[];
  search: InlineSelectSearch;
  selected: readonly string[];
  trigger: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const offered = matchingOptions(options, query);
  return (
    <Popover
      onOpenChange={(open) => {
        if (!open) {
          setQuery("");
        }
      }}
    >
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <InlinePickerContent
        onQueryChange={setQuery}
        query={query}
        search={search}
      >
        <CommandList className="max-h-72 p-1">
          {offered.map((option) => (
            <InlinePickerOption
              key={option.value}
              onSelect={() => onToggle(option.value)}
              selected={selected.includes(option.value)}
              value={option.value}
            >
              <OptionContent option={option} />
            </InlinePickerOption>
          ))}
          {offered.length === 0 ? (
            <InlinePickerMessage>{search.emptyMessage}</InlinePickerMessage>
          ) : null}
        </CommandList>
      </InlinePickerContent>
    </Popover>
  );
}
