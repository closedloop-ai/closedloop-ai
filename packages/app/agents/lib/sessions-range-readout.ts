import { formatNumber } from "@repo/app/shared/lib/format-utils";
import {
  type ListPageRange,
  listPageRange,
} from "@repo/app/shared/lib/list-pagination-readout";

export function sessionsRangeReadout({
  pageIndex,
  pageSize,
  rowsOnPage,
  total,
  isPlaceholderPage = false,
}: {
  pageIndex: number;
  pageSize: number;
  rowsOnPage: number;
  total: number;
  isPlaceholderPage?: boolean;
}): string | null {
  const range = listPageRange({
    isPagingPlaceholder: isPlaceholderPage,
    pageIndex,
    pageSize,
    rowsOnPage,
    total,
  });
  return range ? sessionsRangeSentence(range, total) : null;
}

export function sessionsRangeSentence(
  { from, to }: ListPageRange,
  total: number
): string {
  const unit = total === 1 ? "session" : "sessions";
  if (to === 0) {
    return `Showing 0 of ${formatNumber(total)} ${unit}`;
  }
  return `Showing ${formatNumber(from)}-${formatNumber(to)} of ${formatNumber(total)} ${unit}`;
}
