"use client";

import { FIRST_COLUMN_INDEX } from "@closedloop-ai/design-system/lib/grid-table-aria";
import { GRID_NAV_CELL_ROLE } from "@closedloop-ai/design-system/lib/grid-table-navigation";
import {
  type GridTableAfterRowContextValue,
  useGridTableAfterRow,
} from "@closedloop-ai/design-system/lib/grid-table-v2-after-row";
import {
  PINNED_LEAD_AFTER_UTILITY_CELL_CLASS,
  PINNED_LEAD_CELL_CLASS,
  PINNED_LEAD_UTILITY_CELL_CLASS,
} from "@closedloop-ai/design-system/lib/grid-table-pin";
import { LEAD_CELL_COLUMN_KEY } from "@closedloop-ai/design-system/lib/grid-table-v2-rows";
import { INLINE_CREATE_ROW_ATTRIBUTE } from "@closedloop-ai/design-system/lib/table-inline-create-row-attribute";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import { PlusIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Input } from "./input";

export function TableInlineCreateRow({
  active,
  gridTemplateColumns,
  label,
  onActivate,
  onCancel,
  onCommit,
  placeholder = "Name",
}: {
  active: boolean;
  gridTemplateColumns: string;
  label: string;
  onActivate: () => void;
  onCancel: () => void;
  onCommit: (title: string) => void | Promise<unknown>;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const [isPending, setIsPending] = useState(false);
  const grid = useGridTableAfterRow();
  const isOneColumn = grid?.isNarrowList === true;
  // ISS-14493 IL-29 (the IL-23 add row): the label stays at the left edge as
  // the table scrolls sideways, pinned exactly as the grid pins its identity
  // column (Asana precedent, observed 2026-11-19).
  const pin = isOneColumn ? undefined : grid?.pinnedLead;

  useEffect(() => {
    if (active) {
      inputRef.current?.focus();
    } else {
      setDraft("");
    }
  }, [active]);

  const commit = async () => {
    const title = draft.trim();
    if (!title || pending.current) {
      return;
    }
    pending.current = true;
    setIsPending(true);
    try {
      await onCommit(title);
      setDraft("");
      globalThis.requestAnimationFrame(() => inputRef.current?.focus());
    } catch {
    } finally {
      pending.current = false;
      setIsPending(false);
    }
  };

  return (
    <div
      aria-rowindex={grid?.ariaRowIndex}
      className={cn(
        "grid h-11 items-center border-b bg-background",
        isOneColumn ? "w-full min-w-0" : "min-w-fit"
      )}
      data-grid-row={grid ? "" : undefined}
      data-grid-row-id={grid?.rowId}
      {...{ [INLINE_CREATE_ROW_ATTRIBUTE]: "" }}
      role={grid ? "row" : undefined}
      style={{
        gridTemplateColumns: grid?.gridTemplateColumns ?? gridTemplateColumns,
      }}
    >
      {isOneColumn ? null : (
        <div
          aria-hidden
          className={
            pin?.utilityPinned ? PINNED_LEAD_UTILITY_CELL_CLASS : undefined
          }
        />
      )}
      <div
        className={cn(
          "flex h-full min-w-0 items-center pr-3 pl-4 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          pin &&
            (pin.utilityPinned
              ? PINNED_LEAD_AFTER_UTILITY_CELL_CLASS
              : PINNED_LEAD_CELL_CLASS)
        )}
        style={
          pin?.utilityPinned && pin.identityLeft !== undefined
            ? { left: pin.identityLeft }
            : undefined
        }
        {...buildContentCellProps(grid)}
      >
        {active ? (
          <Input
            aria-label={`${label} name`}
            aria-busy={isPending}
            readOnly={isPending}
            className="h-8 w-full"
            onBlur={() => {
              if (!draft.trim()) {
                onCancel();
              }
            }}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                event.stopPropagation();
                commit();
              } else if (event.key === "Escape") {
                event.preventDefault();
                setDraft("");
                onCancel();
              }
            }}
            placeholder={placeholder}
            ref={inputRef}
            value={draft}
          />
        ) : (
          <button
            className="flex h-8 w-full items-center gap-2 rounded-sm px-2 text-left text-muted-foreground text-sm hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={onActivate}
            type="button"
          >
            <PlusIcon className="size-3.5" />
            {label}
          </button>
        )}
      </div>
    </div>
  );
}

const CONTENT_COLUMN_INDEX = FIRST_COLUMN_INDEX + 1;

function buildContentCellProps(grid: GridTableAfterRowContextValue | null) {
  if (!grid) {
    return {};
  }
  return {
    "aria-colindex": grid.isNarrowList
      ? FIRST_COLUMN_INDEX
      : CONTENT_COLUMN_INDEX,
    role: GRID_NAV_CELL_ROLE,
    ...grid.getCellProps(LEAD_CELL_COLUMN_KEY),
  } as const;
}
