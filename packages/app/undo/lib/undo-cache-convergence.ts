import type { ArtifactActivityFeedResult } from "@repo/api/src/types/artifact-activity-feed";
import {
  UndoCacheFamily,
  undoCacheFamiliesFor,
} from "@repo/api/src/types/undo-cache-families";
import type { QueryClient } from "@tanstack/react-query";
import {
  bulkReceiptFromCommittedIds,
  invalidateFavoriteWriteViewFamilies,
  invalidateForBulkArtifactMutation,
  refreshTagWriteViewFamilies,
} from "../../documents/hooks/bulk-artifact-invalidation";
import {
  artifactActivityFeedPath,
  refreshArtifactActivityFeed,
} from "../../documents/hooks/use-artifact-activity-feed";
import type { ApiClient } from "../../shared/api/create-api-client";
import type { UndoStackEntry } from "./undo-stack";

type ConvergeCacheFamily = (
  queryClient: QueryClient,
  entityIds: readonly string[],
  apiClient: ApiClient
) => Promise<void> | void;

const CONVERGE_CACHE_FAMILY = {
  [UndoCacheFamily.ArtifactViews]: (queryClient, entityIds) =>
    invalidateForBulkArtifactMutation(
      queryClient,
      bulkReceiptFromCommittedIds(entityIds)
    ),
  [UndoCacheFamily.ArtifactPlacementViews]: (queryClient, entityIds) =>
    invalidateForBulkArtifactMutation(
      queryClient,
      bulkReceiptFromCommittedIds(entityIds),
      { allLinkViews: true }
    ),
  [UndoCacheFamily.ArtifactActivityFeed]: async (
    queryClient,
    entityIds,
    apiClient
  ) => {
    await Promise.all(
      entityIds.map((entityId) =>
        refreshArtifactActivityFeed(queryClient, entityId, () =>
          apiClient.get<ArtifactActivityFeedResult>(
            artifactActivityFeedPath(entityId, null)
          )
        )
      )
    );
  },
  [UndoCacheFamily.TagViews]: (queryClient) =>
    refreshTagWriteViewFamilies(queryClient),
  [UndoCacheFamily.FavoriteViews]: (queryClient) =>
    invalidateFavoriteWriteViewFamilies(queryClient),
} as const satisfies Record<UndoCacheFamily, ConvergeCacheFamily>;

export async function convergeUndoCaches(
  queryClients: readonly QueryClient[],
  entry: UndoStackEntry,
  apiClient: ApiClient
): Promise<void> {
  const families = undoCacheFamiliesFor(entry.kind);
  await Promise.all(
    queryClients.flatMap((queryClient) =>
      families.map((family) =>
        CONVERGE_CACHE_FAMILY[family](
          queryClient,
          entry.context.entity.ids,
          apiClient
        )
      )
    )
  );
}
