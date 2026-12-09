"use client";

import { cn } from "@closedloop-ai/design-system/lib/utils";
import { format } from "date-fns/format";
import { isValid } from "date-fns/isValid";
import { parse } from "date-fns/parse";
import { useEffect, useId, useRef, useState } from "react";
import { CHIP_FOCUS_RING_CLASS } from "./chip";
import { DatePickerPopover } from "./date-picker-popover";
import { GridEmptyValue } from "./grid-table-card";
import {
  assertInlineEditFailureBehavior,
  type InlineEditFailureBehavior,
} from "./inline-edit-failure-behavior";
import {
  InlineEditFeedback,
  refocusInlineEditControlIfOwned,
} from "./inline-edit-feedback";
import { INVALID_STATE_UTILITIES } from "./invalid-state";
import { useCommitLedger } from "./use-commit-ledger";

const ISO_DATE_FORMAT = "yyyy-MM-dd";

export function InlineDateCell({
  value,
  onCommit,
  label,
  readOnly = false,
  alignEnd = false,
  dateFormat = "MMM d, yyyy",
  className,
  saveErrorMessage,
  retainRejectedDraft = false,
  onFailureCleared,
  maxDate,
}: Readonly<InlineDateCellProps>) {
  assertInlineEditFailureBehavior(retainRejectedDraft, saveErrorMessage);
  const [shown, setShown] = useState(value);
  const [saveFailed, setSaveFailed] = useState(false);
  const saveErrorMessageId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const failedDraftRef = useRef<string | null>(null);
  const ledger = useCommitLedger(value);

  useEffect(() => {
    ledger.reset(value);
    if (failedDraftRef.current !== null) {
      return;
    }
    setSaveFailed(false);
    setShown(value);
  }, [value, ledger]);

  const selected = parseIsoDate(shown);
  const pickerSelected = parseIsoDate(
    failedDraftRef.current === null ? shown : ledger.current()
  );
  const formatted = selected ? format(selected, dateFormat) : null;

  if (readOnly) {
    if (!formatted) {
      return <GridEmptyValue alignEnd={alignEnd} title={`No ${label}`} />;
    }
    return (
      <span className={cn("truncate text-sm", alignEnd && "ml-auto", className)}>
        {formatted}
      </span>
    );
  }

  const trigger = (
    <button
      aria-describedby={
        saveFailed && saveErrorMessage ? saveErrorMessageId : undefined
      }
      aria-invalid={saveFailed || undefined}
      aria-label={formatted ? `${label}: ${formatted}` : `Set ${label}`}
      className={cn(
        "flex h-7 w-full items-center rounded-md px-1.5 text-left text-sm hover:bg-muted",
        CHIP_FOCUS_RING_CLASS,
        alignEnd && "justify-end",
        saveFailed && ["border", INVALID_STATE_UTILITIES],
        className
      )}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || failedDraftRef.current === null) {
          return;
        }
        event.preventDefault();
        failedDraftRef.current = null;
        setSaveFailed(false);
        setShown(ledger.current());
        onFailureCleared?.();
      }}
      ref={triggerRef}
      type="button"
    >
      {formatted ?? <GridEmptyValue title={`Set ${label}`} />}
    </button>
  );

  return (
    <div className="flex w-full min-w-0 flex-col">
      <DatePickerPopover
        dateFormat={dateFormat}
        onSelect={(date) => {
          if (failedDraftRef.current !== null && date === null) {
            failedDraftRef.current = null;
            setSaveFailed(false);
            setShown(ledger.current());
            onFailureCleared?.();
            return;
          }
          const next = date ? format(date, ISO_DATE_FORMAT) : "";
          failedDraftRef.current = null;
          setSaveFailed(false);
          setShown(next);
          ledger.submit(
            next,
            onCommit,
            (resolved) => {
              if (failedDraftRef.current !== null) {
                refocusInlineEditControlIfOwned(triggerRef.current);
                return;
              }
              setShown(resolved);
            },
            ({ accepted, authoritative, submitted }) => {
              if (accepted && authoritative) {
                failedDraftRef.current = null;
                setSaveFailed(false);
              } else if (authoritative && retainRejectedDraft) {
                failedDraftRef.current = submitted;
                setSaveFailed(true);
                refocusInlineEditControlIfOwned(triggerRef.current);
              }
            }
          );
        }}
        toDate={parseIsoDate(maxDate ?? "") ?? undefined}
        trigger={trigger}
        value={pickerSelected}
      />
      {saveFailed && saveErrorMessage ? (
        <InlineEditFeedback
          alignEnd={alignEnd}
          id={saveErrorMessageId}
          message={saveErrorMessage}
          truncate
        />
      ) : null}
    </div>
  );
}

export type InlineDateCellProps = {
  value: string;
  onCommit: (next: string) => Promise<unknown> | void;
  label: string;
  readOnly?: boolean;
  alignEnd?: boolean;
  dateFormat?: string;
  className?: string;
  onFailureCleared?: () => void;
  maxDate?: string;
} & InlineEditFailureBehavior;

function parseIsoDate(value: string): Date | null {
  if (!value) {
    return null;
  }
  const parsed = parse(value, ISO_DATE_FORMAT, new Date());
  return isValid(parsed) ? parsed : null;
}
