"use client";

import { ARTIFACT_ACTIVITY_FEED_DEFAULT_LIMIT } from "@repo/api/src/types/artifact-activity-feed";
import { useInfiniteQuery } from "@tanstack/react-query";
import {
  useBranchesDataSource,
  useBranchesQueryContext,
} from "../data-source/provider";
import { branchActivityQueryKey } from "./branch-query-keys";

type ActivityCursor = string | null;

export function useBranchActivityFeed(branchId: string) {
  const source = useBranchesDataSource();
  const queryContext = useBranchesQueryContext();
  const activityPage = source.activityPage;
  const query = useInfiniteQuery(
    {
      queryKey: branchActivityQueryKey(
        source.scope,
        queryContext.queryIdentity,
        branchId
      ),
      queryFn: ({ pageParam }: { pageParam: ActivityCursor }) => {
        if (!activityPage) {
          throw new Error("Branch activity is not available from this source");
        }
        return activityPage({
          branchId,
          cursor: pageParam ?? undefined,
          limit: ARTIFACT_ACTIVITY_FEED_DEFAULT_LIMIT,
        });
      },
      initialPageParam: null as ActivityCursor,
      getNextPageParam: (lastPage): ActivityCursor => lastPage.nextCursor,
      select: (data) => data.pages.flatMap((page) => page.items),
      enabled: activityPage !== undefined && branchId.length > 0,
      staleTime: 30_000,
      refetchOnMount: "always",
    },
    queryContext.queryClient
  );
  return { ...query, supported: activityPage !== undefined };
}
