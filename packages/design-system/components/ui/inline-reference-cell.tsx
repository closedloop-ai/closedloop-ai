"use client";

import { cn } from "@closedloop-ai/design-system/lib/utils";
import { type ReactNode, useState } from "react";
import { Button } from "./button";
import { CommandList } from "./command";
import { GridEmptyValue } from "./grid-table-card";
import {
  INLINE_CELL_TRIGGER_CLASS,
  InlinePickerContent,
  InlinePickerOption,
} from "./inline-select-cell";
import { Popover, PopoverTrigger } from "./popover";
import { sameOrderedValues, useCommitLedger } from "./use-commit-ledger";
import { useSerializedCommit } from "./use-serialized-commit";

export function InlineReferenceCell({
  values,
  multiple = false,
  options,
  onCommit,
  label,
  renderValues,
  valueLabel,
  search,
  query,
  onQueryChange,
  listStatus,
  listFooter,
  clearLabel,
  done,
  onOpenChange,
  readOnly = false,
  primaryEditor = false,
  className,
}: Readonly<InlineReferenceCellProps>) {
  const [open, setOpen] = useState(false);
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

  const changeOpen = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };
  const commit = (next: readonly string[]) => {
    setShown(next);
    ledger.submit(next, dispatch, setShown);
  };
  const choose = (value: string) => {
    const current = ledger.current();
    if (multiple) {
      commit(
        current.includes(value)
          ? current.filter((candidate) => candidate !== value)
          : [...current, value]
      );
      return;
    }
    if (!(current.length === 1 && current[0] === value)) {
      commit([value]);
    }
    changeOpen(false);
  };

  const names = shown.map(valueLabel).join(", ");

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
    <Popover onOpenChange={changeOpen} open={open}>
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
        onQueryChange={onQueryChange}
        query={query}
        search={search}
      >
        <CommandList className="max-h-72 p-1">
          {listStatus ??
            options.map((option) => (
              <ReferenceOptionItem
                key={option.value}
                onChoose={choose}
                option={option}
                selected={shown.includes(option.value)}
              />
            ))}
          {listFooter}
        </CommandList>
        {multiple && done && shown.length > 0 ? (
          <div className="flex items-center justify-between border-t px-3 py-2">
            <span className="text-muted-foreground text-xs">
              {done.summary(shown.length)}
            </span>
            <Button
              onClick={() => changeOpen(false)}
              size="sm"
              type="button"
              variant="ghost"
            >
              {done.label}
            </Button>
          </div>
        ) : null}
        {!multiple && clearLabel !== undefined && shown.length > 0 ? (
          <div className="border-t p-2">
            <Button
              className="w-full text-muted-foreground"
              onClick={() => {
                commit([]);
                changeOpen(false);
              }}
              size="sm"
              type="button"
              variant="ghost"
            >
              {clearLabel}
            </Button>
          </div>
        ) : null}
      </InlinePickerContent>
    </Popover>
  );
}

export type InlineReferenceOption = {
  value: string;
  label: string;
  description?: string;
  adornment?: ReactNode;
  meta?: ReactNode;
};

export type InlineReferenceCellProps = {
  values: readonly string[];
  multiple?: boolean;
  options: readonly InlineReferenceOption[];
  onCommit: (next: readonly string[]) => Promise<unknown> | void;
  label: string;
  renderValues: (values: readonly string[]) => ReactNode;
  valueLabel: (value: string) => string;
  search: { label: string; placeholder: string };
  query: string;
  onQueryChange: (query: string) => void;
  listStatus?: ReactNode;
  listFooter?: ReactNode;
  clearLabel?: string;
  done?: { label: string; summary: (count: number) => ReactNode };
  onOpenChange?: (open: boolean) => void;
  readOnly?: boolean;
  primaryEditor?: boolean;
  className?: string;
};

function ReferenceOptionItem({
  onChoose,
  option,
  selected,
}: {
  onChoose: (value: string) => void;
  option: InlineReferenceOption;
  selected: boolean;
}) {
  return (
    <InlinePickerOption
      onSelect={() => onChoose(option.value)}
      selected={selected}
      value={option.value}
    >
      {option.adornment}
      <span className="shrink-0 font-mono text-muted-foreground text-xs">
        {option.label}
      </span>
      {option.description ? (
        <span className="min-w-0 flex-1 truncate">{option.description}</span>
      ) : null}
      {option.meta}
    </InlinePickerOption>
  );
}

const TRIGGER_CLASS = cn(INLINE_CELL_TRIGGER_CLASS, "gap-1");
