import { invalidateForBulkArtifactMutation } from "@repo/app/documents/hooks/bulk-artifact-invalidation";
import type { QueryClient } from "@tanstack/react-query";
import { projectTreeKeys } from "../hooks/project-tree-keys";
import { projectArtifactBoardPageKeys } from "../hooks/use-project-artifact-board-page";

export type ArtifactPlacementInvalidationReceipt = {
  affectedArtifactIds?: readonly string[];
  affectedProjectIds: readonly string[];
};

export function invalidateArtifactPlacementViews(
  queryClient: QueryClient,
  receipt: ArtifactPlacementInvalidationReceipt
): void {
  const bulkCoversTrees = Boolean(receipt.affectedArtifactIds?.length);
  for (const projectId of new Set(receipt.affectedProjectIds)) {
    if (!bulkCoversTrees) {
      queryClient.invalidateQueries({
        queryKey: projectTreeKeys.detail(projectId),
      });
    }
    queryClient.invalidateQueries({
      queryKey: projectArtifactBoardPageKeys.project(projectId),
    });
  }
  if (!receipt.affectedArtifactIds?.length) {
    return;
  }
  invalidateForBulkArtifactMutation(
    queryClient,
    { committedIds: receipt.affectedArtifactIds },
    { allLinkViews: true }
  );
}
