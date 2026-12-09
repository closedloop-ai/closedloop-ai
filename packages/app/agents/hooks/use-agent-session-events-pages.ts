"use client";

import type { AgentSessionEventsPage } from "@repo/api/src/types/agent-session-events-page";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { shouldRetryQuery } from "../../shared/query/query-client";
import { useAgentSessionsDataSource } from "../data-source/provider";
import {
  firstSessionEventsPageParam,
  isSessionEventsRepeatedCursor,
  isSessionEventsWalkRefusal,
  nextSessionEventsPageParam,
  SessionEventsCursorLoopError,
  SessionEventsUnpageableSourceError,
} from "../lib/session-events-pages";
import { agentSessionKeys } from "./agent-session-keys";

/**
 * ISS-9857: the pages of a session's event stream past the detail prefix.
 * Every page (the first included) lands through `fetchNextPage`, never a
 * query refetch.
 *
 * ISS-14591: with `walk` set, the next page is requested as soon as the last
 * one lands, so the stream fills in behind a detail that is already on screen.
 * The walk stops at the last page and after a failed page; `loadMore` resumes
 * it.
 *
 * Two consequences of the manual shape, both deliberate:
 *  - `hasNextPage` is `false` before the first fetch (there is no page to derive
 *    it from), so a caller must not read it alone to decide whether a
 *    continuation exists — see {@link useAgentSessionEventsPages}' `hasMore`.
 *  - A disabled query is excluded from invalidation refetches, so loaded pages
 *    are stale-but-present until the walk is re-keyed. The key carries the
 *    first cursor (`agentSessionKeys.eventsPages`), so a detail refetch that
 *    moves the prefix boundary starts a fresh walk rather than serving pages
 *    loaded after the old boundary as a continuation of the new one.
 */
export function useAgentSessionEventsPages(input: {
  sessionId: string;
  firstCursor: string;
  limit?: number;
  walk: boolean;
}) {
  const dataSource = useAgentSessionsDataSource();
  const { sessionId, firstCursor, limit, walk } = input;

  const query = useInfiniteQuery({
    queryKey: agentSessionKeys.eventsPages(
      dataSource.scope,
      sessionId,
      firstCursor
    ),
    initialPageParam: firstSessionEventsPageParam(firstCursor),
    queryFn: ({ pageParam }) => {
      if (isSessionEventsRepeatedCursor(pageParam)) {
        throw new SessionEventsCursorLoopError();
      }
      if (!dataSource.eventsPage) {
        throw new SessionEventsUnpageableSourceError();
      }
      return dataSource.eventsPage({
        id: sessionId,
        cursor: pageParam.cursor,
        limit,
      });
    },
    getNextPageParam: (lastPage, _pages, _lastParam, allParams) =>
      nextSessionEventsPageParam(lastPage, allParams),

    retry: (failureCount, error) =>
      !isSessionEventsWalkRefusal(error) &&
      shouldRetryQuery(failureCount, error),
    enabled: false,
  });

  const { data, hasNextPage, fetchNextPage, isFetching, isError } = query;

  // loaded yet" is "more to load", never "done". No pages at all is the same
  // state: the live bridge reopens a one-page exhausted walk to that.
  const hasMore = data === undefined || data.pages.length === 0 || hasNextPage;
  // Keyed on `data`, not only the fetching flag: a page can land without any
  // render having seen it in flight, and `data` changes with every page.
  useEffect(() => {
    const more = data === undefined || data.pages.length === 0 || hasNextPage;
    if (walk && more && !isFetching && !isError) {
      fetchNextPage({ cancelRefetch: false });
    }
  }, [walk, data, hasNextPage, isFetching, isError, fetchNextPage]);

  return {
    pages: data?.pages ?? NO_PAGES,
    hasMore,
    isLoading: query.isFetching,
    isError: query.isError,

    loadMore: () => {
      query.fetchNextPage({ cancelRefetch: false });
    },
  };
}

const NO_PAGES: readonly AgentSessionEventsPage[] = [];
