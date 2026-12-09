import {
  DocumentsIndexState,
  resolveDocumentsIndexState,
} from "@repo/app/documents/lib/documents-index-state";
import type { ArtifactDateDimension } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-date-dimension";
import {
  type ArtifactListEmptyNoun,
  ArtifactListEmptyStateKind,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-empty-copy";
import type { ArtifactListEmptyStatePort } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-empty-state";

export function artifactListState({
  dateDimension,
  filtersActive,
  isServerPaged,
  keysetTotal,
  localMatchCount,
  read,
}: {
  dateDimension: ArtifactDateDimension;
  filtersActive: boolean;
  isServerPaged: boolean;
  keysetTotal?: number | null;
  localMatchCount: number;
  read: {
    isLoading: boolean;
    isFetching: boolean;
    isError: boolean;
    rowCount: number;
  };
}): DocumentsIndexState {
  const hasSearch =
    filtersActive || (dateDimension.present && dateDimension.range !== "all");
  if (
    isServerPaged &&
    keysetTotal === 0 &&
    hasSearch &&
    !read.isLoading &&
    !read.isError
  ) {
    return DocumentsIndexState.NoResults;
  }
  return resolveDocumentsIndexState({
    ...read,
    rowCount: isServerPaged ? (keysetTotal ?? read.rowCount) : read.rowCount,
    matchCount: keysetTotal ?? localMatchCount,
    hasSearch,
  });
}

export function artifactListLoadingLabel(noun: "documents" | "issues"): string {
  return `Loading ${noun}…`;
}

export function artifactListEmptyState(
  state: DocumentsIndexState,
  noun: ArtifactListEmptyNoun,
  onRetry: () => void
): ArtifactListEmptyStatePort | undefined {
  const kind = Object.values(ArtifactListEmptyStateKind).find(
    (candidate) => candidate === state
  );
  return kind ? { noun, onRetry, state: kind } : undefined;
}
