"use client";

import { useStatusColumnContentWidth } from "@repo/app/shared/hooks/use-status-column-content-width";
import { type RefObject, useRef } from "react";

export function useFittedStatusColumnWidths(
  columnWidths: Readonly<Record<string, number>>,
  resultsRef: RefObject<HTMLDivElement | null>
): Readonly<Record<string, number>> {
  const unmeasuredRef = useRef<HTMLDivElement>(null);
  const hasReaderWidth = hasReaderStatusWidth(columnWidths);
  const contentWidth = useStatusColumnContentWidth(
    hasReaderWidth ? unmeasuredRef : resultsRef
  );

  return hasReaderWidth || contentWidth <= 0
    ? columnWidths
    : { ...columnWidths, [STATUS_COLUMN_ID]: contentWidth };
}

export function hasReaderStatusWidth(
  columnWidths: Readonly<Record<string, number>>
): boolean {
  return columnWidths[STATUS_COLUMN_ID] !== undefined;
}

export const STATUS_COLUMN_ID = "status";
