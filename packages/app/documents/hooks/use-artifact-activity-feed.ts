"use client";

import type { ArtifactActivityFeedResult } from "@repo/api/src/types/artifact-activity-feed";
import { ARTIFACT_ACTIVITY_FEED_DEFAULT_LIMIT } from "@repo/api/src/types/artifact-activity-feed";
import {
  type InfiniteData,
  type QueryClient,
  useInfiniteQuery,
} from "@tanstack/react-query";
import { useApiClient } from "../../shared/api/use-api-client";

export const artifactActivityFeedKeys = {
  all: ["artifact-activity-feed"] as const,
  detail: (documentId: string) =>
    [...artifactActivityFeedKeys.all, documentId] as const,
};

type ActivityCursor = string | null;

export function useArtifactActivityFeed(
  documentId: string,
  options?: { enabled?: boolean }
) {
  const apiClient = useApiClient();

  return useInfiniteQuery({
    queryKey: artifactActivityFeedKeys.detail(documentId),
    queryFn: ({ pageParam }: { pageParam: ActivityCursor }) => {
      return apiClient.get<ArtifactActivityFeedResult>(
        artifactActivityFeedPath(documentId, pageParam)
      );
    },
    initialPageParam: null as ActivityCursor,
    getNextPageParam: (lastPage): ActivityCursor => lastPage.nextCursor,
    select: (data) => {
      const seen = new Set<string>();
      return data.pages
        .flatMap((page) => page.items)
        .filter((item) => {
          if (seen.has(item.id)) {
            return false;
          }
          seen.add(item.id);
          return true;
        });
    },
    enabled: options?.enabled ?? !!documentId,
    staleTime: 30 * 1000,
  });
}

export function artifactActivityFeedPagesRead(
  queryClient: QueryClient,
  documentId: string
): number {
  return (
    queryClient.getQueryData<
      InfiniteData<ArtifactActivityFeedResult, ActivityCursor>
    >(artifactActivityFeedKeys.detail(documentId))?.pages.length ?? 0
  );
}

export async function refreshArtifactActivityFeed(
  queryClient: QueryClient,
  documentId: string,
  fetchLatest: () => Promise<ArtifactActivityFeedResult>
): Promise<void> {
  const queryKey = artifactActivityFeedKeys.detail(documentId);
  const cached =
    queryClient.getQueryData<
      InfiniteData<ArtifactActivityFeedResult, ActivityCursor>
    >(queryKey);
  if (!cached) {
    return;
  }
  try {
    const latest = await fetchLatest();
    queryClient.setQueryData<
      InfiniteData<ArtifactActivityFeedResult, ActivityCursor>
    >(queryKey, (current) => {
      if (!current) {
        return current;
      }
      const currentHead = current.pages[0]?.items[0];
      const latestHead = latest.items[0];
      if (
        currentHead &&
        latestHead &&
        new Date(currentHead.createdAt).getTime() >
          new Date(latestHead.createdAt).getTime()
      ) {
        return current;
      }
      const latestIds = new Set(latest.items.map((item) => item.id));
      const retainedFirstPageItems =
        current.pages[0]?.items.filter((item) => !latestIds.has(item.id)) ?? [];
      return {
        ...current,
        pages: [
          {
            ...latest,
            items: [...latest.items, ...retainedFirstPageItems],
          },
          ...current.pages.slice(1),
        ],
      };
    });
  } catch {
    await queryClient.invalidateQueries({ queryKey, refetchType: "none" });
  }
}

export function artifactActivityFeedPath(
  documentId: string,
  pageParam: ActivityCursor
): string {
  const params = new URLSearchParams({
    limit: String(ARTIFACT_ACTIVITY_FEED_DEFAULT_LIMIT),
  });
  if (pageParam) {
    params.set("cursor", pageParam);
  }
  return `/documents/${documentId}/activity?${params.toString()}`;
}
