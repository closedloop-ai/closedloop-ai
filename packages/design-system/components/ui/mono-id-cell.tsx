"use client";

import { cn } from "@closedloop-ai/design-system/lib/utils";
import { CHIP_FOCUS_RING_CLASS } from "./chip";
import { GridEmptyValue } from "./grid-table-card";
import type { SortDirection } from "./sortable-column-header";

const SEGMENT_PATTERN = /\d+|\D+/g;
const DIGITS_ONLY_PATTERN = /^\d+$/;
const LEADING_ZEROS_PATTERN = /^0+(?=\d)/;

export function MonoIdCell({
  value,
  label,
  onSelect,
  alignEnd = false,
  className,
}: Readonly<MonoIdCellProps>) {
  if (!value) {
    return <GridEmptyValue alignEnd={alignEnd} title={`No ${label}`} />;
  }

  const accessibleName = `${label} ${value}`;
  const textClassName = cn(
    "truncate font-mono text-sm",
    alignEnd && "ml-auto",
    className
  );

  if (onSelect) {
    return (
      <button
        aria-label={accessibleName}
        className={cn(
          textClassName,
          "rounded-md text-left hover:underline",
          CHIP_FOCUS_RING_CLASS
        )}
        onClick={onSelect}
        title={value}
        type="button"
      >
        {value}
      </button>
    );
  }

  return (
    <span className={textClassName} title={value}>
      <span aria-hidden>{value}</span>
      <span className="sr-only">{accessibleName}</span>
    </span>
  );
}

export function isMonoIdCellEmpty(value: string | null | undefined): boolean {
  return !value;
}

export function compareMonoIds(
  a: string | null | undefined,
  b: string | null | undefined,
  direction: SortDirection = "asc"
): number {
  const left = a ?? "";
  const right = b ?? "";
  if (!(left || right)) {
    return 0;
  }
  if (!left) {
    return 1;
  }
  if (!right) {
    return -1;
  }
  const ascending = compareSegments(segmentsOf(left), segmentsOf(right));
  return direction === "desc" ? -ascending : ascending;
}

export type MonoIdCellProps = {
  value: string | null | undefined;
  label: string;
  onSelect?: () => void;
  alignEnd?: boolean;
  className?: string;
};

function segmentsOf(value: string): string[] {
  return value.match(SEGMENT_PATTERN) ?? [];
}

function compareSegments(left: string[], right: string[]): number {
  const shared = Math.min(left.length, right.length);
  for (let index = 0; index < shared; index += 1) {
    const result = compareSegment(left[index], right[index]);
    if (result !== 0) {
      return result;
    }
  }
  return left.length - right.length;
}

function compareSegment(left: string, right: string): number {
  const bothNumeric =
    DIGITS_ONLY_PATTERN.test(left) && DIGITS_ONLY_PATTERN.test(right);
  if (bothNumeric) {
    return compareDigitRuns(left, right);
  }
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

function compareDigitRuns(left: string, right: string): number {
  const leftDigits = left.replace(LEADING_ZEROS_PATTERN, "");
  const rightDigits = right.replace(LEADING_ZEROS_PATTERN, "");
  if (leftDigits.length !== rightDigits.length) {
    return leftDigits.length - rightDigits.length;
  }
  if (leftDigits === rightDigits) {
    return 0;
  }
  return leftDigits < rightDigits ? -1 : 1;
}
