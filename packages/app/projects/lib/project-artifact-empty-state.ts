import {
  artifactListEmptyState,
  artifactListState,
} from "../../artifacts/lib/artifact-list-state";
import { DocumentsIndexState } from "../../documents/lib/documents-index-state";
import type { ArtifactListEmptyStatePort } from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-empty-state";
import type { ArtifactListShellController } from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";

export function projectArtifactEmptyState(
  controller: Pick<
    ArtifactListShellController,
    "dateDimension" | "filtersActive" | "sortedArtifacts"
  >,
  input: {
    failed: boolean;
    hasMoreRootPages?: boolean;
    loading: boolean;
    onRetry: () => void;
    rowCount: number;
  }
): ArtifactListEmptyStatePort | undefined {
  const state = artifactListState({
    dateDimension: controller.dateDimension,
    filtersActive: controller.filtersActive,
    isServerPaged: false,
    localMatchCount: controller.sortedArtifacts.length,
    read: {
      isLoading: input.loading,
      isFetching: false,
      isError: input.failed,
      rowCount: input.rowCount,
    },
  });
  if (
    input.hasMoreRootPages === true &&
    (state === DocumentsIndexState.FirstUseEmpty ||
      state === DocumentsIndexState.NoResults)
  ) {
    return undefined;
  }
  return artifactListEmptyState(state, "artifacts", input.onRetry);
}
