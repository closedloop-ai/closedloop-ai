"use client";

import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import {
  bulkReceiptFromCommittedIds,
  invalidateForBulkArtifactMutation,
} from "../../../documents/hooks/bulk-artifact-invalidation";
import {
  useFavoriteArtifacts,
  useToggleFavoriteArtifact,
} from "../../../documents/hooks/use-artifact-favorites";
import {
  useFavoriteArtifactIds,
  usePendingFavoriteArtifactIds,
} from "../../../documents/hooks/use-favorite-artifact-ids";
import {
  type SessionsFavoriteController,
  toSessionsBulkFavoriteOutcome,
} from "./sessions-list-interactions";

export function useSessionsFavoritesController(
  enabled: boolean
): SessionsFavoriteController | undefined {
  const queryClient = useQueryClient();
  const { favoriteIds, isUnavailable: isFavoritesUnavailable } =
    useFavoriteArtifactIds(useFavoriteArtifacts({ enabled }));
  const pendingIds = usePendingFavoriteArtifactIds();
  const toggleFavoriteArtifact = useToggleFavoriteArtifact();

  return useMemo(() => {
    if (!enabled) {
      return undefined;
    }
    return {
      favoriteIds,
      isUnavailable: isFavoritesUnavailable,
      pendingIds,
      onBulkChange: async (
        rows: readonly SessionTableRow[],
        favorited: boolean
      ) => {
        const outcome = toSessionsBulkFavoriteOutcome(
          rows,
          await Promise.allSettled(
            rows.map((row) =>
              toggleFavoriteArtifact.mutateAsync({
                artifactId: row.id,
                isFavorite: !favorited,
              })
            )
          )
        );
        invalidateForBulkArtifactMutation(
          queryClient,
          bulkReceiptFromCommittedIds(outcome.succeededIds)
        );
        return outcome;
      },
      onChange: (row: SessionTableRow, favorited: boolean) =>
        toggleFavoriteArtifact.mutate({
          artifactId: row.id,
          isFavorite: !favorited,
        }),
    };
  }, [
    enabled,
    favoriteIds,
    isFavoritesUnavailable,
    pendingIds,
    queryClient,
    toggleFavoriteArtifact,
  ]);
}
