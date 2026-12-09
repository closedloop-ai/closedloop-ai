import {
  deriveListEmptyReason,
  ListEmptyReason,
} from "@repo/api/src/list-empty-state";
import { ArtifactListEmptyStateKind } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-empty-copy";

export const DocumentsIndexState = {
  Loading: "loading",

  Populated: "populated",

  FirstUseEmpty: ArtifactListEmptyStateKind.FirstUseEmpty,

  NoResults: ArtifactListEmptyStateKind.NoResults,

  BlockingError: ArtifactListEmptyStateKind.BlockingError,

  StaleAfterFailedRefresh: "stale-after-failed-refresh",

  StaleNoResults: ArtifactListEmptyStateKind.StaleNoResults,
} as const;
export type DocumentsIndexState =
  (typeof DocumentsIndexState)[keyof typeof DocumentsIndexState];

export type DocumentsIndexReadState = {
  isLoading: boolean;

  isFetching: boolean;

  isError: boolean;

  rowCount: number;

  matchCount: number;

  hasSearch: boolean;
};

export function resolveDocumentsIndexState(
  read: DocumentsIndexReadState
): DocumentsIndexState {
  if (read.isLoading || (read.rowCount === 0 && read.isFetching)) {
    return DocumentsIndexState.Loading;
  }
  const reason = deriveListEmptyReason({
    isUnavailable: read.isError,

    hasActiveFilters: read.hasSearch && read.rowCount > 0,
  });
  if (reason === ListEmptyReason.Unavailable) {
    return resolveUnavailableState(read);
  }
  if (reason === ListEmptyReason.Filtered && read.matchCount === 0) {
    return DocumentsIndexState.NoResults;
  }
  if (read.rowCount === 0) {
    return DocumentsIndexState.FirstUseEmpty;
  }
  return DocumentsIndexState.Populated;
}

function resolveUnavailableState(
  read: DocumentsIndexReadState
): DocumentsIndexState {
  if (read.rowCount === 0) {
    return DocumentsIndexState.BlockingError;
  }
  if (read.hasSearch && read.matchCount === 0) {
    return DocumentsIndexState.StaleNoResults;
  }
  return DocumentsIndexState.StaleAfterFailedRefresh;
}
