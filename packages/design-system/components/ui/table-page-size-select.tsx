"use client";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./select";


export const TABLE_PAGE_SIZE_OPTIONS = [25, 50, 100] as const;

export const TABLE_PAGE_SIZE_OPTIONS_EXTENDED = [
  ...TABLE_PAGE_SIZE_OPTIONS,
  250,
  500,
] as const;

export const DEFAULT_TABLE_PAGE_SIZE = 25;

export function TablePageSizeSelect({
  pageSize,
  onPageSizeChange,
  options = TABLE_PAGE_SIZE_OPTIONS,
  disabled = false,
}: {
  pageSize: number;
  onPageSizeChange: (pageSize: number) => void;
  options?: readonly number[];
  disabled?: boolean;
}) {
  return (
    <Select
      disabled={disabled}
      onValueChange={(value) => {
        if (disabled) {
          return;
        }
        onPageSizeChange(Number.parseInt(value, 10));
      }}
      value={String(pageSize)}
    >
      <SelectTrigger
        aria-label="Rows per page"
        className="h-8 w-auto shrink-0 gap-1 text-xs"
        disabled={disabled}
        size="sm"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option} value={String(option)}>
            {option} / page
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function resolveLegalTablePageSize(
  pageSize: number,
  options: readonly number[]
): number {
  const [first, ...rest] = options;
  if (!(Number.isFinite(pageSize) && pageSize > 0)) {
    return first;
  }
  let best = first;
  for (const option of rest) {
    if (Math.abs(option - pageSize) < Math.abs(best - pageSize)) {
      best = option;
    }
  }
  return best;
}

export function buildTableRangeReadout({
  page,
  pageSize,
  total,
  noun,
  isTotalPartial = false,
  range,
}: {
  page: number;
  pageSize: number;
  total: number;
  noun: string;
  isTotalPartial?: boolean;
  range?: { from: number; to: number };
}): string | null {
  if (total <= 0) {
    return null;
  }
  const firstIndex = Math.min(page * pageSize, Math.max(0, total - 1));
  const first = range ? range.from : firstIndex + 1;
  const last = range
    ? Math.min(range.to, total)
    : Math.min(firstIndex + pageSize, total);
  const totalText = `${total.toLocaleString()}${isTotalPartial ? "+" : ""}`;
  return `${first.toLocaleString()}–${last.toLocaleString()} of ${totalText} ${noun}`;
}
