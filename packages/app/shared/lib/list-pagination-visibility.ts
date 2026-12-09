export function shouldRenderListPagination({
  hasPageableRows,
  isGroupedClientSide,
  isPagingPlaceholder,
}: {
  hasPageableRows: boolean;
  isGroupedClientSide: boolean;
  isPagingPlaceholder: boolean;
}): boolean {
  if (isGroupedClientSide) {
    return false;
  }
  return isPagingPlaceholder || hasPageableRows;
}
