"use client";


import { cn } from "@closedloop-ai/design-system/lib/utils";
import type { GridTableListSurfaceMode } from "./grid-table-list-surface";
import { type FocusEvent, type ReactNode, useLayoutEffect, useRef } from "react";

export function GridTableToolbar({
  activeFilters,
  className,
  compact,
  expanded,
  leading,
  mode,
  primary,
  trailing,
}: {
  activeFilters?: ReactNode;
  className?: string;
  compact?: ReactNode;
  expanded?: ReactNode;
  leading?: ReactNode;
  mode?: GridTableListSurfaceMode;
  primary?: ReactNode;
  trailing?: ReactNode;
}) {
  const compactRef = useRef<HTMLDivElement>(null);
  const expandedRef = useRef<HTMLDivElement>(null);
  const focusedSlot = useRef<GridTableListSurfaceMode | null>(null);
  const slotFocusGeneration = useRef(0);
  const previousMode = useRef(mode);

  useLayoutEffect(() => {
    if (
      mode &&
      previousMode.current &&
      mode !== previousMode.current &&
      focusedSlot.current === previousMode.current &&
      globalThis.document.activeElement === globalThis.document.body
    ) {
      const incoming = mode === "compact" ? compactRef.current : expandedRef.current;
      incoming
        ?.querySelector<HTMLElement>("button:not(:disabled), [role='combobox'], a[href]")
        ?.focus();
    }
    previousMode.current = mode;
  }, [mode]);

  const onSlotBlur = (
    event: FocusEvent<HTMLDivElement>,
    slot: GridTableListSurfaceMode
  ) => {
    if (event.relatedTarget && event.currentTarget.contains(event.relatedTarget)) {
      return;
    }
    if (event.relatedTarget) {
      focusedSlot.current = null;
      return;
    }
    const generation = slotFocusGeneration.current;
    globalThis.queueMicrotask(() => {
      if (slotFocusGeneration.current === generation && focusedSlot.current === slot) {
        focusedSlot.current = null;
      }
    });
  };

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <div className="flex min-w-min flex-wrap items-center gap-2">
        {leading}
        {primary}
        {expanded && mode !== "compact" ? (
          <div
            className={cn(
              GRID_TABLE_TOOLBAR_CLUSTER_CLASS,
              mode ? "contents" : "hidden md:contents"
            )}
            data-slot={GRID_TABLE_TOOLBAR_EXPANDED_SLOT}
            onBlurCapture={(event) => onSlotBlur(event, "expanded")}
            onFocusCapture={() => {
              slotFocusGeneration.current += 1;
              focusedSlot.current = "expanded";
            }}
            ref={expandedRef}
          >
            {expanded}
          </div>
        ) : null}
        {compact && mode !== "expanded" ? (
          // ISS-14493 IL-4: wrapped compact controls start at the gutter.
          <div
            className={mode ? "contents" : "contents md:hidden"}
            data-slot={GRID_TABLE_TOOLBAR_COMPACT_SLOT}
            onBlurCapture={(event) => onSlotBlur(event, "compact")}
            onFocusCapture={() => {
              slotFocusGeneration.current += 1;
              focusedSlot.current = "compact";
            }}
            ref={compactRef}
          >
            {compact}
          </div>
        ) : null}
        {trailing}
      </div>
      {activeFilters}
    </div>
  );
}

export const GRID_TABLE_TOOLBAR_EXPANDED_SLOT = "grid-table-toolbar-expanded";

export const GRID_TABLE_TOOLBAR_COMPACT_SLOT = "grid-table-toolbar-compact";

const GRID_TABLE_TOOLBAR_CLUSTER_CLASS = "[&>:first-child]:ml-auto";
