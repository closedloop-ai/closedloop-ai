import { stableStringify } from "@closedloop-ai/loops-api/stable-stringify";
import { parseSessionSortRule } from "@repo/api/src/types/agent-session-sort";
import {
  LIST_PAGE_CAPABILITY,
  type ListPage,
  ListPageRefusal,
} from "@repo/api/src/types/list-page-contract";
import { ListQueryRefusal } from "@repo/api/src/types/list-query-expression";
import { DESKTOP_SESSION_LIST_QUERY_CAPABILITY } from "@repo/api/src/types/session-list-query-capabilities";
import { z } from "zod";

export type LocalSessionsListCursor = {
  v: 1;
  local: true;
  offset: number;
  q: string;
};

export type LocalSessionsListPageFilters = {
  sorts?: readonly string[];
  limit?: number;
  offset?: number;
  countOnly?: boolean;
};

export type LocalSessionsListPageRequest<
  TFilters extends LocalSessionsListPageFilters,
> = {
  filters: TFilters;
  limit: number;
  cursor?: string;
};

type LocalSessionsListResponse<TItem> = {
  items: TItem[];
  total: number;
  componentScope?: string;
};

export type LocalSessionsListPage<TItem> = ListPage<TItem> & {
  componentScope?: string;
};

export type LocalSessionsListPageRefusal = ListPageRefusal | ListQueryRefusal;

export type LocalSessionsListPageResult<TItem> =
  | { page: LocalSessionsListPage<TItem> }
  | { refused: LocalSessionsListPageRefusal };

const localCursorSchema = z
  .object({
    v: z.literal(1),
    local: z.literal(true),
    offset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    q: z.string(),
  })
  .strict();

export async function readLocalSessionsListPage<
  TFilters extends LocalSessionsListPageFilters,
  TItem,
>(
  request: LocalSessionsListPageRequest<TFilters>,
  readList: (
    filters: TFilters & { limit: number; offset: number }
  ) => Promise<LocalSessionsListResponse<TItem>>
): Promise<LocalSessionsListPageResult<TItem>> {
  if (
    sortRuleCount(request.filters) >
    DESKTOP_SESSION_LIST_QUERY_CAPABILITY.maxSortRules
  ) {
    return { refused: ListQueryRefusal.TooManySortRules };
  }
  const q = localSessionsListQueryIdentity(request);
  let offset = 0;
  if (request.cursor !== undefined) {
    const decoded = decodeLocalSessionsCursor(request.cursor);
    if (!decoded) {
      return { refused: ListPageRefusal.CursorMalformed };
    }
    if (decoded.q !== q) {
      return { refused: ListPageRefusal.CursorQueryMismatch };
    }
    offset = decoded.offset;
  }
  const response = await readList({
    ...request.filters,
    limit: request.limit,
    offset,
  });
  const nextOffset = offset + response.items.length;
  const hasMore = response.items.length > 0 && nextOffset < response.total;
  return {
    page: {
      items: response.items,
      hasMore,
      ...(hasMore
        ? { nextCursor: encodeLocalSessionsCursor({ offset: nextOffset, q }) }
        : {}),
      ...(request.cursor === undefined ? { total: response.total } : {}),
      ...(response.componentScope === undefined
        ? {}
        : { componentScope: response.componentScope }),
      pageInfo: {
        capability: LIST_PAGE_CAPABILITY,
        limit: request.limit,
        now: new Date().toISOString(),
      },
    },
  };
}

export function isLocalSessionsCursor(cursor: string): boolean {
  return decodeLocalSessionsCursor(cursor) !== null;
}

export function encodeLocalSessionsCursor({
  offset,
  q,
}: {
  offset: number;
  q: string;
}): string {
  const cursor: LocalSessionsListCursor = { v: 1, local: true, offset, q };
  return toBase64Url(JSON.stringify(cursor));
}

export function decodeLocalSessionsCursor(
  cursor: string
): LocalSessionsListCursor | null {
  let decoded: unknown;
  try {
    decoded = JSON.parse(fromBase64Url(cursor));
  } catch {
    return null;
  }
  const parsed = localCursorSchema.safeParse(decoded);
  return parsed.success ? parsed.data : null;
}

export function localSessionsListQueryIdentity(
  request: LocalSessionsListPageRequest<LocalSessionsListPageFilters>
): string {
  const {
    limit: _limit,
    offset: _offset,
    countOnly: _countOnly,
    ...filters
  } = request.filters;
  return stableStringify({ filters });
}

function sortRuleCount(filters: LocalSessionsListPageFilters): number {
  const rules = filters.sorts;
  if (!Array.isArray(rules)) {
    return 0;
  }
  return new Set(
    rules.map((rule) => {
      const trimmed = rule.trim();
      return parseSessionSortRule(trimmed)?.column ?? trimmed;
    })
  ).size;
}

function toBase64Url(text: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(TRAILING_PADDING, "");
}

function fromBase64Url(encoded: string): string {
  const base64 = encoded.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(base64);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

const TRAILING_PADDING = /=+$/;
