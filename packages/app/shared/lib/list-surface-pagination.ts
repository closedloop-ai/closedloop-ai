import { resolveCappedTotalPages } from "@repo/api/src/utils/math";
import { resolvePaginationBounds } from "@repo/design-system/components/ui/table-pagination-v2";

export function resolveListSurfacePagination<TRow>({
  isGrouped,
  isServerDriven,
  maxOffset,
  page,
  pageSize,
  rows,
  serverTotalRows,
}: {
  isGrouped: boolean;
  isServerDriven: boolean;
  maxOffset?: number;
  page: number;
  pageSize: number;
  rows: readonly TRow[];
  serverTotalRows?: number;
}): { pagedRows: readonly TRow[]; safePage: number; totalPages: number } {
  const total = serverTotalRows ?? rows.length;
  const totalPages = resolveCappedTotalPages(total, pageSize, maxOffset);
  const { safePage } = resolvePaginationBounds(page, totalPages);
  if (isGrouped || isServerDriven) {
    return { pagedRows: rows, safePage, totalPages };
  }
  const start = safePage * pageSize;
  return {
    pagedRows: rows.slice(start, start + pageSize),
    safePage,
    totalPages,
  };
}
