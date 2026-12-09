"use client";

import { useEffect } from "react";

export function useLoadCountedBoardLanes(
  lanes: readonly {
    collapsed?: boolean;
    count?: number | null;
    rootIds: readonly string[];
  }[],
  query: {
    fetchNextPage: () => Promise<unknown>;
    hasNextPage: boolean;
    isFetchNextPageError: boolean;
    isFetchingNextPage: boolean;
  }
): boolean {
  const awaitingCards = lanes.some(
    (lane) =>
      !lane.collapsed &&
      typeof lane.count === "number" &&
      lane.count > 0 &&
      lane.rootIds.length === 0
  );
  const loading =
    awaitingCards && query.hasNextPage && !query.isFetchNextPageError;
  const { fetchNextPage, isFetchingNextPage } = query;
  useEffect(() => {
    if (loading && !isFetchingNextPage) {
      fetchNextPage();
    }
  }, [fetchNextPage, isFetchingNextPage, loading]);
  return loading;
}
