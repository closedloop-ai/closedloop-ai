export function listPageRange({
  isPagingPlaceholder,
  pageIndex,
  pageSize,
  rowsOnPage,
  total,
}: {
  isPagingPlaceholder: boolean;
  pageIndex: number;
  pageSize: number;
  rowsOnPage: number;
  total: number;
}): ListPageRange | null {
  if (isPagingPlaceholder) {
    return null;
  }
  if (total === 0 || rowsOnPage === 0) {
    return { from: 0, to: 0 };
  }
  const from = pageIndex * pageSize + 1;
  return { from, to: Math.min(from + rowsOnPage - 1, total) };
}

export type ListPageRange = { from: number; to: number };
