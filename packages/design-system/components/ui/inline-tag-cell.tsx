"use client";

import { cn } from "@closedloop-ai/design-system/lib/utils";
import { PlusIcon } from "lucide-react";
import { Fragment, type ReactNode, useState } from "react";
import { CommandItem, CommandList } from "./command";
import { GridEmptyValue } from "./grid-table-card";
import {
  INLINE_CELL_TRIGGER_CLASS,
  InlinePickerContent,
  InlinePickerMessage,
  InlinePickerOption,
} from "./inline-select-cell";
import { Popover, PopoverTrigger } from "./popover";
import { sameOrderedValues, useCommitLedger } from "./use-commit-ledger";
import { useSerializedCommit } from "./use-serialized-commit";

export function InlineTagCell({
  values,
  options,
  onCommit,
  label,
  renderValues,
  renderSelected,
  search,
  onCreate,
  createdContent,
  readOnly = false,
  primaryEditor = false,
  className,
}: Readonly<InlineTagCellProps>) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [created, setCreated] = useState<string | null>(null);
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

  const commit = (next: readonly string[]) => {
    setShown(next);
    ledger.submit(next, dispatch, setShown);
  };
  const toggle = (value: string) => {
    const current = ledger.current();
    commit(
      current.includes(value)
        ? current.filter((candidate) => candidate !== value)
        : [...current, value]
    );
    setQuery("");
  };
  const create = (value: string) => {
    onCreate?.(value);
    const current = ledger.current();
    if (!current.includes(value)) {
      commit([...current, value]);
    }
    setCreated(value);
    setQuery("");
  };

  const names = shown.map((value) => optionLabel(options, value)).join(", ");

  if (readOnly) {
    if (shown.length === 0) {
      return <GridEmptyValue title={`No ${label}`} />;
    }
    return (
      <span className={cn("flex min-w-0 items-center gap-1", className)}>
        {renderValues(shown)}
      </span>
    );
  }

  return (
    <Popover
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setQuery("");
          setCreated(null);
        }
      }}
      open={open}
    >
      <PopoverTrigger asChild>
        <button
          aria-label={names ? `Edit ${label}, currently ${names}` : `Set ${label}`}
          className={cn(TRIGGER_CLASS, className)}
          data-grid-primary-editor={primaryEditor ? "" : undefined}
          type="button"
        >
          {shown.length > 0 ? (
            renderValues(shown)
          ) : (
            <GridEmptyValue title={`Set ${label}`} />
          )}
        </button>
      </PopoverTrigger>
      <InlinePickerContent
        header={
          renderSelected && shown.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1 border-b px-2 py-1.5">
              {shown.map((value) => (
                <Fragment key={value}>
                  {renderSelected(value, () => toggle(value))}
                </Fragment>
              ))}
            </div>
          ) : null
        }
        onQueryChange={setQuery}
        query={query}
        search={search}
      >
        {created !== null && createdContent ? (
          createdContent(created, () => setCreated(null))
        ) : (
          <TagOptionList
            onCreate={create}
            onToggle={toggle}
            options={options}
            query={query}
            search={search}
            shown={shown}
          />
        )}
      </InlinePickerContent>
    </Popover>
  );
}

export type InlineTagOption = {
  value: string;
  label: string;
  content?: ReactNode;
};

export type InlineTagSearch = {
  label: string;
  placeholder: string;
  createLabel: (query: string) => ReactNode;
  emptyMessage: ReactNode;
};

export type InlineTagCellProps = {
  values: readonly string[];
  options: readonly InlineTagOption[];
  onCommit: (next: readonly string[]) => Promise<unknown> | void;
  label: string;
  renderValues: (values: readonly string[]) => ReactNode;
  renderSelected?: (value: string, remove: () => void) => ReactNode;
  search: InlineTagSearch;
  onCreate?: (value: string) => void;
  createdContent?: (value: string, finish: () => void) => ReactNode;
  readOnly?: boolean;
  primaryEditor?: boolean;
  className?: string;
};

function TagOptionList({
  onCreate,
  onToggle,
  options,
  query,
  search,
  shown,
}: {
  onCreate: (value: string) => void;
  onToggle: (value: string) => void;
  options: readonly InlineTagOption[];
  query: string;
  search: InlineTagSearch;
  shown: readonly string[];
}) {
  const trimmed = query.trim();
  const normalized = trimmed.toLowerCase();
  const known = new Set(options.map((option) => option.value));
  const every: readonly InlineTagOption[] = [
    ...options,
    ...shown
      .filter((value) => !known.has(value))
      .map((value): InlineTagOption => ({ value, label: value })),
  ];
  const offered = every.filter((option) =>
    option.label.toLowerCase().includes(normalized)
  );
  const exactMatch = every.some(
    (option) => option.label.toLowerCase() === normalized
  );
  const canCreate = trimmed !== "" && !exactMatch;

  return (
    <CommandList className="max-h-64 p-1">
      {offered.map((option) => (
        <InlinePickerOption
          key={option.value}
          onSelect={() => onToggle(option.value)}
          selected={shown.includes(option.value)}
          value={option.value}
        >
          {option.content ?? <span className="truncate">{option.label}</span>}
        </InlinePickerOption>
      ))}
      {canCreate ? (
        <CommandItem
          onSelect={() => onCreate(trimmed)}
          value={`${CREATE_ITEM_VALUE}${trimmed}`}
        >
          <PlusIcon aria-hidden />
          {search.createLabel(trimmed)}
        </CommandItem>
      ) : null}
      {offered.length === 0 && trimmed === "" ? (
        <InlinePickerMessage>{search.emptyMessage}</InlinePickerMessage>
      ) : null}
    </CommandList>
  );
}

function optionLabel(options: readonly InlineTagOption[], value: string) {
  return options.find((option) => option.value === value)?.label ?? value;
}

const CREATE_ITEM_VALUE = "\u0000create:";

const TRIGGER_CLASS = cn(INLINE_CELL_TRIGGER_CLASS, "gap-1");
