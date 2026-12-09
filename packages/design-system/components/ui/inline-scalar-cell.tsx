"use client";

import {
  focusCellFromRowClick,
  GRID_CELL_SELECTOR,
  GridNavigationKey,
  resolveNextGridCell,
} from "@closedloop-ai/design-system/lib/grid-table-navigation";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import {
  type KeyboardEvent,
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { CHIP_FOCUS_RING_CLASS } from "./chip";
import { GridEmptyValue } from "./grid-table-card";
import { InlineDateCell } from "./inline-date-cell";
import {
  assertInlineEditFailureBehavior,
  type InlineEditFailureBehavior,
} from "./inline-edit-failure-behavior";
import {
  InlineEditFeedback,
  refocusInlineEditControlIfOwned,
} from "./inline-edit-feedback";
import { Input } from "./input";
import { useCommitLedger } from "./use-commit-ledger";
import { useDirtyEditGuard } from "./use-dirty-edit-guard";

export function InlineScalarCell({
  type = "text",
  invalidMessage,
  maxDate,
  draftRejection,
  restingValue,
  restingValueMatches,
  ...rest
}: Readonly<InlineScalarCellProps>) {
  assertInlineEditFailureBehavior(
    rest.retainRejectedDraft,
    rest.saveErrorMessage
  );
  if (type === "date") {
    return <InlineDateCell {...rest} maxDate={maxDate} />;
  }
  if (type === "number" && (invalidMessage ?? "").trim().length === 0) {
    throw new Error(BLANK_NUMERIC_INVALID_MESSAGE_ERROR);
  }
  return (
    <InlineTextScalarCell
      {...rest}
      draftRejection={draftRejection}
      restingValue={restingValue}
      restingValueMatches={restingValueMatches}
      invalidMessage={invalidMessage}
      type={type}
    />
  );
}

type InlineScalarCellBaseProps = {
  value: string;
  onCommit: (next: string) => Promise<unknown> | void;
  label: string;
  readOnly?: boolean;
  alignEnd?: boolean;
  className?: string;
  onFailureCleared?: () => void;
  selectOnMount?: boolean;
} & InlineEditFailureBehavior;

export type InlineScalarCellProps = InlineScalarCellBaseProps &
  (
    | {
        type?: "text";
        invalidMessage?: never;
        maxDate?: never;
        draftRejection?: InlineScalarDraftRejection;
        restingValue?: string;
        restingValueMatches?: (draft: string) => boolean;
      }
    | {
        type: "date";
        invalidMessage?: never;
        maxDate?: string;
        draftRejection?: never;
        restingValue?: never;
        restingValueMatches?: never;
      }
    | {
        type: "number";
        invalidMessage: string;
        maxDate?: never;
        draftRejection?: InlineScalarDraftRejection;
        restingValue?: string;
        restingValueMatches?: (draft: string) => boolean;
      }
  );

export type InlineScalarDraftRejection = (draft: string) => string | null;

function InlineTextScalarCell({
  value,
  onCommit,
  label,
  type,
  readOnly = false,
  alignEnd = false,
  className,
  invalidMessage,
  saveErrorMessage,
  retainRejectedDraft = false,
  onFailureCleared,
  selectOnMount = false,
  draftRejection,
  restingValue,
  restingValueMatches,
}: Readonly<
  InlineScalarCellBaseProps & {
    type: "number" | "text";
    invalidMessage?: string;
    draftRejection?: InlineScalarDraftRejection;
    restingValue?: string;
    restingValueMatches?: (draft: string) => boolean;
  }
>) {
  const [draft, setDraft] = useState(value);
  const [editing, setEditing] = useState(false);
  const [focused, setFocused] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [draftRefusal, setDraftRefusal] = useState<string | null>(null);
  const draftRefusalRef = useRef<string | null>(null);
  const invalidMessageId = useId();
  const draftRefusalId = useId();
  const saveErrorMessageId = useId();
  const restingValueId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const keepsFocusRef = useRef(false);
  const takeFocusOnMount = useCallback((node: HTMLElement | null) => {
    if (node && keepsFocusRef.current) {
      node.focus();
    }
  }, []);
  const mountedFocusedRef = useRef(false);
  const attachField = useCallback(
    (node: HTMLInputElement | null) => {
      inputRef.current = node;
      if (node === null) {
        setFocused(false);
      }
      if (selectOnMount && node && !mountedFocusedRef.current) {
        mountedFocusedRef.current = true;
        keepsFocusRef.current = true;
        node.focus();
        node.select();
        return;
      }
      takeFocusOnMount(node);
    },
    [selectOnMount, takeFocusOnMount]
  );
  const cancelingRef = useRef(false);
  const badInputRef = useRef(false);
  const draftRef = useRef(value);
  const refuseDraft = (message: string | null) => {
    draftRefusalRef.current = message;
    setDraftRefusal(message);
  };
  const applyDraft = (next: string, badInput = false) => {
    draftRef.current = next;
    badInputRef.current = badInput;
    setDraft(next);
    setInvalid(badInput);
    refuseDraft(null);
  };
  const ledger = useCommitLedger(value);
  const failedDraftRef = useRef<string | null>(null);

  const refocusIfOwned = () => {
    const field = inputRef.current;
    refocusInlineEditControlIfOwned(field);
  };

  const hasUncommittedEdit = () =>
    !(readOnly || badInputRef.current) &&
    draftRef.current !== ledger.current();

  useLayoutEffect(() => {
    const holdsTyping = hasUncommittedEdit();
    ledger.reset(value);
    if (!holdsTyping) {
      failedDraftRef.current = null;
      setSaveFailed(false);
      applyDraft(value);
    }
  }, [value, ledger]);

  useDirtyEditGuard({
    hasUncommittedEdit,
    commit: () => {
      if (
        hasUncommittedEdit() &&
        (draftRejection?.(draftRef.current) ?? null) === null
      ) {
        ledger.submit(draftRef.current, onCommit, nothingToRepaint);
      }
    },
  });

  if (readOnly) {
    if (!value) {
      return <GridEmptyValue alignEnd={alignEnd} title={`No ${label}`} />;
    }
    return (
      <span
        className={cn(
          "truncate text-sm",
          type === "number" && "tabular-nums",
          alignEnd && "ml-auto",
          className
        )}
      >
        {restingValue ?? value}
      </span>
    );
  }

  if (!(editing || value)) {
    return (
      <button
        aria-label={`Set ${label}`}
        className={cn(
          "flex h-7 w-full items-center rounded-md px-1.5 text-left hover:bg-muted",
          CHIP_FOCUS_RING_CLASS,
          alignEnd && "justify-end",
          className
        )}
        onBlur={() => {
          keepsFocusRef.current = false;
        }}
        onClick={() => {
          keepsFocusRef.current = true;
          setEditing(true);
        }}
        ref={takeFocusOnMount}
        type="button"
      >
        <GridEmptyValue title={`Set ${label}`} />
      </button>
    );
  }

  const commit = () => {
    if (inputRef.current?.validity.badInput) {
      return;
    }
    if (draft === ledger.current()) {
      setEditing(Boolean(draft));
      if (failedDraftRef.current !== null) {
        failedDraftRef.current = null;
        setSaveFailed(false);
        onFailureCleared?.();
      }
      return;
    }
    const refusal = draftRejection?.(draft) ?? null;
    refuseDraft(refusal);
    if (refusal !== null) {
      setEditing(true);
      return;
    }
    setEditing(Boolean(draft));
    failedDraftRef.current = null;
    setSaveFailed(false);
    ledger.submit(
      draft,
      onCommit,
      (resolved) => {
        if (failedDraftRef.current !== null) {
          setEditing(true);
          refocusIfOwned();
          return;
        }
        applyDraft(resolved);
        setEditing(Boolean(resolved));
      },
      ({ accepted, authoritative, submitted }) => {
        if (accepted && authoritative) {
          failedDraftRef.current = null;
          setSaveFailed(false);
        } else if (authoritative && retainRejectedDraft) {
          failedDraftRef.current = submitted;
          setSaveFailed(true);
          setEditing(true);
          refocusIfOwned();
        }
      }
    );
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const field = event.currentTarget;
    if (event.key === "Enter") {
      if (field.validity.badInput) {
        return;
      }
      commit();
      if (failedDraftRef.current === null && draftRefusalRef.current === null) {
        returnFocusToGridCell(field);
      }
      return;
    }
    if (event.key === "Escape") {
      applyDraft(ledger.current());
      failedDraftRef.current = null;
      setSaveFailed(false);
      cancelingRef.current = true;
      if (!returnFocusToGridCell(field)) {
        cancelingRef.current = false;
        setEditing(Boolean(ledger.current()));
      }
      return;
    }
    const nextCell = adjacentGridCellForTab(event);
    if (nextCell) {
      event.preventDefault();
      nextCell.focus();
    }
  };

  const showsResting =
    restingValue !== undefined &&
    !focused &&
    (restingValueMatches ? restingValueMatches(draft) : draft === value) &&
    !invalid &&
    !saveFailed &&
    draftRefusal === null;
  const announcesInvalid = invalid && Boolean(invalidMessage);
  const describedBy = [
    showsResting ? restingValueId : null,
    announcesInvalid ? invalidMessageId : null,
    draftRefusal === null ? null : draftRefusalId,
    saveFailed && saveErrorMessage ? saveErrorMessageId : null,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="relative flex w-full min-w-0 flex-col">
      {showsResting ? (
        <span
          aria-hidden="true"
          id={restingValueId}
          className={cn(
            "pointer-events-none absolute inset-x-0 top-0 flex h-7 items-center truncate px-1.5 text-sm",
            type === "number" && "tabular-nums",
            alignEnd && "justify-end"
          )}
        >
          {restingValue}
        </span>
      ) : null}
      <Input
        aria-describedby={describedBy || undefined}
        aria-valuetext={
          showsResting && type === "number" ? restingValue : undefined
        }
        aria-invalid={
          invalid || saveFailed || draftRefusal !== null || undefined
        }
        aria-label={label}
        className={cn(
          "h-7 min-w-0 border-transparent bg-transparent px-1.5 text-sm shadow-none hover:bg-muted focus-visible:bg-background",
          type === "number" && "tabular-nums",
          alignEnd && "text-right",
          showsResting && "text-transparent",
          className
        )}
        onBlur={() => {
          keepsFocusRef.current = false;
          setFocused(false);
          if (cancelingRef.current) {
            cancelingRef.current = false;
            setEditing(Boolean(ledger.current()));
            return;
          }
          commit();
        }}
        onChange={(event) => {
          const next = event.target.value;
          applyDraft(next, event.target.validity.badInput);
          if (failedDraftRef.current !== null && next === ledger.current()) {
            setSaveFailed(false);
          }
        }}
        onInput={(event) => {
          const { badInput } = event.currentTarget.validity;
          badInputRef.current = badInput;
          setInvalid(badInput);
        }}
        onFocus={() => {
          keepsFocusRef.current = true;
          setFocused(true);
        }}
        onKeyDown={handleKeyDown}
        ref={attachField}
        type={type}
        value={draft}
      />
      {announcesInvalid ? (
        <InlineEditFeedback
          alignEnd={alignEnd}
          id={invalidMessageId}
          message={invalidMessage ?? ""}
          truncate
        />
      ) : null}
      {draftRefusal === null ? null : (
        <InlineEditFeedback
          alignEnd={alignEnd}
          id={draftRefusalId}
          message={draftRefusal}
          truncate
        />
      )}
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

export const BLANK_NUMERIC_INVALID_MESSAGE_ERROR =
  "InlineScalarCell: a `number` cell needs a non-blank `invalidMessage`; a blank one refuses the draft in silence.";

function nothingToRepaint() {
}

function returnFocusToGridCell(field: HTMLElement): boolean {
  const cell = focusCellFromRowClick(field);
  return cell != null && field.ownerDocument.activeElement === cell;
}

function adjacentGridCellForTab(
  event: KeyboardEvent<HTMLInputElement>
): HTMLElement | null {
  if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey) {
    return null;
  }
  const cell = event.currentTarget.closest<HTMLElement>(GRID_CELL_SELECTOR);
  if (!cell) {
    return null;
  }
  return resolveNextGridCell(
    cell,
    event.shiftKey ? GridNavigationKey.ArrowLeft : GridNavigationKey.ArrowRight
  );
}
