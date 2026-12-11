export const SESSIONS_PAGE_PARAM = "page";

export function parseSessionsPageIndex(value: string | null): number {
  if (value === null) {
    return 0;
  }

  const page = Number(value);
  return Number.isInteger(page) && page > 0 ? page - 1 : 0;
}

export function writeSessionsPageParam(
  params: URLSearchParams,
  pageIndex: number
): void {
  if (pageIndex <= 0) {
    params.delete(SESSIONS_PAGE_PARAM);
    return;
  }

  params.set(SESSIONS_PAGE_PARAM, String(pageIndex + 1));
}
