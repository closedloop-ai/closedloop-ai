import {
  LIST_PAGE_CAPABILITY,
  type ListPageInfo,
} from "@repo/api/src/types/list-page-contract";

/**
 * A story's keyset page info for the `limit` the request names, at the
 * story's fixed `now`. `list` names the list in a refusal.
 */
export function keysetStoryPageInfo(
  list: string,
  searchParams: URLSearchParams,
  now: string
): ListPageInfo {
  const limit = Number(searchParams.get("limit"));
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new Error(`Invalid ${list} keyset story page size`);
  }
  return { capability: LIST_PAGE_CAPABILITY, limit, now };
}

/**
 * One keyset page of `rows` the way the API pages it: `limit` rows from the
 * opaque `cursor` (here the row offset), with `nextCursor` while rows remain.
 * `list` names the list in a refusal.
 */
export function keysetStoryPage<Row>(
  list: string,
  rows: readonly Row[],
  searchParams: URLSearchParams,
  pageInfo: ListPageInfo
) {
  const offset = Number(searchParams.get("cursor") ?? "0");
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new Error(`Invalid ${list} keyset story cursor`);
  }
  const items = rows.slice(offset, offset + pageInfo.limit);
  const nextOffset = offset + items.length;
  const hasMore = nextOffset < rows.length;
  return {
    items,
    total: rows.length,
    hasMore,
    ...(hasMore ? { nextCursor: String(nextOffset) } : {}),
    pageInfo,
  };
}
