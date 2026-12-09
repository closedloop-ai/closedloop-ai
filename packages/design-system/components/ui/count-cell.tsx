"use client";

import { type CountNoun, pluralize } from "@closedloop-ai/design-system/lib/count-noun";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import type { ReactNode } from "react";
import { Chip } from "./chip";
import { GridEmptyValue } from "./grid-table-card";
import { Skeleton } from "./skeleton";
import type { SortDirection } from "./sortable-column-header";

export function CountCell({
  count,
  noun,
  icon,
  loading = false,
  alignEnd = false,
  size,
  onSelect,
  renderLink,
  className,
}: Readonly<CountCellProps>) {
  const alignClass = alignEnd ? "ml-auto" : undefined;
  const { state, value: resolved } = resolveCountCellState(count, loading);

  if (state === CountCellState.Loading) {
    return (
      <span className={cn("inline-flex items-center", alignClass, className)}>
        <Skeleton aria-hidden className="h-6 w-12 rounded-full" />
        <span className="sr-only">{countCellLoadingLabel(noun)}</span>
      </span>
    );
  }

  if (state === CountCellState.Unknown) {
    return (
      <EmptyCount
        className={cn(alignClass, className)}
        text={countCellUnavailableLabel(noun)}
      />
    );
  }
  if (state === CountCellState.Zero) {
    return (
      <EmptyCount
        className={cn(alignClass, className)}
        text={countCellZeroLabel(noun)}
      />
    );
  }

  const formatted = COUNT_FORMAT.format(resolved);
  const accessibleName = countCellAccessibleName(noun, resolved);
  const content = (
    <>
      {icon}
      <span className="tabular-nums">{formatted}</span>
    </>
  );

  if (renderLink || onSelect) {
    return (
      <InteractiveCount
        accessibleName={accessibleName}
        className={cn("gap-1", alignClass, className)}
        content={content}
        onSelect={onSelect}
        renderLink={renderLink}
        size={size}
      />
    );
  }
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-muted-foreground text-sm",
        alignClass,
        className
      )}
    >
      {icon}
      <span aria-hidden className="tabular-nums">
        {formatted}
      </span>
      <span className="sr-only">{accessibleName}</span>
    </span>
  );
}

export function isCountCellEmpty(
  count: number | null | undefined,
  loading = false
): boolean {
  const { state } = resolveCountCellState(count, loading);
  return state === CountCellState.Zero || state === CountCellState.Unknown;
}

export function compareCountValues(
  a: number | null | undefined,
  b: number | null | undefined,
  direction: SortDirection = "asc"
): number {
  const left = resolveCount(a);
  const right = resolveCount(b);
  if (left === null && right === null) {
    return 0;
  }
  if (left === null) {
    return 1;
  }
  if (right === null) {
    return -1;
  }
  const ascending = left - right;
  return direction === "desc" ? -ascending : ascending;
}


export type CountCellProps = {
  count: number | null | undefined;
  noun: CountNoun;
  icon?: ReactNode;
  loading?: boolean;
  alignEnd?: boolean;
  size?: "default" | "lg" | "sm";
  onSelect?: () => void;
  renderLink?: (content: ReactNode, accessibleName: string) => ReactNode;
  className?: string;
};

function InteractiveCount({
  accessibleName,
  className,
  content,
  onSelect,
  renderLink,
  size,
}: Readonly<{
  accessibleName: string;
  className: string;
  content: ReactNode;
  onSelect?: () => void;
  renderLink?: (content: ReactNode, accessibleName: string) => ReactNode;
  size?: "default" | "lg" | "sm";
}>) {
  return (
    <Chip
      aria-label={accessibleName}
      asChild
      className={className}
      interactive
      size={size}
      variant="muted"
    >
      {renderLink ? (
        renderLink(content, accessibleName)
      ) : (
        <button onClick={onSelect} type="button">
          {content}
        </button>
      )}
    </Chip>
  );
}

function EmptyCount({
  className,
  text,
}: Readonly<{ className?: string; text: string }>) {
  return (
    <span className={cn("inline-flex items-center", className)}>
      <GridEmptyValue title={text} />
      <span className="sr-only">{text}</span>
    </span>
  );
}

const COUNT_FORMAT = new Intl.NumberFormat(undefined);

function resolveCount(count: number | null | undefined): number | null {
  if (count == null || !Number.isSafeInteger(count) || count < 0) {
    return null;
  }
  return count;
}

const CountCellState = {
  Loading: "loading",
  Unknown: "unknown",
  Zero: "zero",
  Count: "count",
} as const;
type CountCellState = (typeof CountCellState)[keyof typeof CountCellState];

function resolveCountCellState(
  count: number | null | undefined,
  loading: boolean
): { state: CountCellState; value: number } {
  if (loading) {
    return { state: CountCellState.Loading, value: 0 };
  }
  const resolved = resolveCount(count);
  if (resolved === null) {
    return { state: CountCellState.Unknown, value: 0 };
  }
  if (resolved === 0) {
    return { state: CountCellState.Zero, value: 0 };
  }
  return { state: CountCellState.Count, value: resolved };
}

export function countCellLoadingLabel(noun: CountNoun): string {
  return `Loading ${pluralize(noun, 0)}`;
}

export function countCellUnavailableLabel(noun: CountNoun): string {
  return `${pluralize(noun, 0)} unavailable`;
}

export function countCellZeroLabel(noun: CountNoun): string {
  return `No ${pluralize(noun, 0)}`;
}

export function countCellAccessibleName(noun: CountNoun, count: number): string {
  return `${COUNT_FORMAT.format(count)} ${pluralize(noun, count)}`;
}
