"use client";

import type { TokenTrendResponse } from "@repo/api/src/types/agent-component-analytics";
import {
  type DefaultError,
  type InfiniteData,
  type RefetchOptions,
  type UseInfiniteQueryOptions,
  useInfiniteQuery,
} from "@tanstack/react-query";
import { useCallback, useEffect, useMemo } from "react";
import { useApiClient } from "../../shared/api/use-api-client";
import { shouldRetryQuery } from "../../shared/query/query-client";
import {
  FIRST_TOKEN_TREND_PAGE,
  isRepeatedCursor,
  mergeTokenTrendPages,
  nextTokenTrendPageParam,
  TokenTrendCursorLoopError,
  type TokenTrendPageParam,
  type TokenTrendPageRequest,
} from "../lib/token-trend-pages";

export const agentComponentTokenTrendKeys = {
  all: ["agent-component-token-trend"] as const,
  detail: (slug: string, userId?: string) =>
    [...agentComponentTokenTrendKeys.all, slug, userId ?? "all"] as const,
};

export type TokenTrendQueryData = InfiniteData<
  TokenTrendResponse,
  TokenTrendPageParam
>;

export function tokenTrendQueryData(
  page: TokenTrendResponse
): TokenTrendQueryData {
  return { pages: [page], pageParams: [FIRST_TOKEN_TREND_PAGE] };
}

type TokenTrendQueryKey = ReturnType<
  typeof agentComponentTokenTrendKeys.detail
>;

type TokenTrendQueryOptions = UseInfiniteQueryOptions<
  TokenTrendResponse,
  DefaultError,
  TokenTrendQueryData,
  TokenTrendQueryKey,
  TokenTrendPageParam
>;

/**
 * TanStack Query hook for the per-(component, model) token-trend time series.
 *
 * Calls GET /agent-components/{slug}/token-trend (org-visible, withAnyAuth).
 * The slug is the org-level identity slug `${kind}::${normalizedKey}` and is
 * URL-encoded on the wire. Returns token/cost/latency/truncation points ordered
 * ascending by session start, plus a deduped model legend.
 *
 * ISS-9851: one read is bounded at `MAX_TOKEN_TREND_USAGE_ROWS` usage rows, so
 * a hot component answers with a `nextCursor` instead of the whole window. This
 * is an infinite query that follows the cursor by itself until the window is
 * exhausted, and hands every consumer the pages read so far as ONE merged
 * response — so the chart draws page one as soon as it lands, disclosed as
 * `truncated` while the rest load, and fills in behind it. Each page is its own
 * fetch: a failed page retries from its own cursor, never from page one, and
 * leaving the page aborts the fetch in flight rather than reading pages nobody
 * will see.
 *
 * Disabled when `slug` is empty so the query never fires with a bad path.
 *
 * @param slug    Org-level identity slug of the component.
 * @param userId  Optional user scope for the personal optimization view.
 * @param options Standard TanStack Query options (staleTime, enabled, etc.).
 *
 * @example
 *   const { data, isLoading, isError } = useAgentComponentTokenTrend(slug);
 */
export function useAgentComponentTokenTrend(
  slug: string,
  userId?: string,
  options?: Omit<
    TokenTrendQueryOptions,
    "queryKey" | "queryFn" | "initialPageParam" | "getNextPageParam" | "select"
  >
) {
  const apiClient = useApiClient();

  const query = useInfiniteQuery({
    queryKey: agentComponentTokenTrendKeys.detail(slug, userId),
    initialPageParam: FIRST_TOKEN_TREND_PAGE,
    queryFn: ({ pageParam, signal }) => {
      if (isRepeatedCursor(pageParam)) {
        throw new TokenTrendCursorLoopError();
      }
      return apiClient.get<TokenTrendResponse>(
        tokenTrendPath(slug, userId, pageParam),
        { signal }
      );
    },
    getNextPageParam: (lastPage, pages, _lastParam, allParams) =>
      nextTokenTrendPageParam(lastPage, pages[0], allParams),
    retry: (failureCount, error) =>
      !(error instanceof TokenTrendCursorLoopError) &&
      shouldRetryQuery(failureCount, error),
    enabled: Boolean(slug),
    ...options,
  });

  const { data, hasNextPage, isFetching, isError, fetchNextPage, refetch } =
    query;

  const pagesRead = data?.pages.length ?? 0;
  useEffect(() => {
    if (pagesRead > 0 && hasNextPage && !isFetching && !isError) {
      fetchNextPage({ cancelRefetch: false });
    }
  }, [pagesRead, hasNextPage, isFetching, isError, fetchNextPage]);

  const merged = useMemo(() => mergedTokenTrend(data), [data]);

  const refetchMerged = useCallback(
    async (refetchOptions?: RefetchOptions) => {
      const result = await refetch(refetchOptions);
      return { ...result, data: mergedTokenTrend(result.data) };
    },
    [refetch]
  );

  return { ...query, data: merged, refetch: refetchMerged };
}

function tokenTrendPath(
  slug: string,
  userId: string | undefined,
  page: TokenTrendPageRequest
): string {
  const params = new URLSearchParams();
  if (userId) {
    params.set("userId", userId);
  }
  if (page.since) {
    params.set("since", page.since);
  }
  if (page.until) {
    params.set("until", page.until);
  }
  if (page.cursor) {
    params.set("cursor", page.cursor);
  }
  const qs = params.toString();
  return `/agent-components/${encodeURIComponent(slug)}/token-trend${
    qs ? `?${qs}` : ""
  }`;
}

function mergedTokenTrend(
  data: InfiniteData<TokenTrendResponse> | undefined
): TokenTrendResponse | undefined {
  return data ? mergeTokenTrendPages(data.pages) : undefined;
}
