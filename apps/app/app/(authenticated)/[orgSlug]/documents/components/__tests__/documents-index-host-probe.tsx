import type { ArtifactListProps } from "@repo/app/artifacts/components/artifact-list";
import { DocumentsStaleRefreshNotice } from "@repo/app/documents/components/documents-stale-refresh-notice";
import {
  DocumentsIndexState,
  resolveDocumentsIndexState,
} from "@repo/app/documents/lib/documents-index-state";
import { ArtifactListEmptyState } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-empty-state";

export function DocumentsIndexHostProbe({
  observe,
  ...props
}: ArtifactListProps & {
  observe: (props: Record<string, unknown>) => void;
}) {
  const state = resolveDocumentsIndexState({
    isLoading: props.isLoading,
    isFetching: props.isFetching,
    isError: props.isError,
    rowCount: props.documents.length,
    matchCount: props.documents.length,
    hasSearch: false,
  });
  const blocking =
    state === DocumentsIndexState.BlockingError ||
    state === DocumentsIndexState.FirstUseEmpty ||
    state === DocumentsIndexState.NoResults ||
    state === DocumentsIndexState.StaleNoResults;
  observe({ ...props, isLoading: state === DocumentsIndexState.Loading });
  return (
    <>
      <div data-testid="toolbar" />
      {blocking ? (
        <ArtifactListEmptyState onRetry={props.refetch} state={state} />
      ) : (
        <>
          {state === DocumentsIndexState.StaleAfterFailedRefresh ? (
            <DocumentsStaleRefreshNotice onRetry={props.refetch} />
          ) : null}
          <div ref={props.setScrollContainer}>
            <div data-testid="documents-view" />
            {state === DocumentsIndexState.Loading ? (
              <div data-testid="documents-view-loading" />
            ) : null}
          </div>
          {props.pagination}
        </>
      )}
    </>
  );
}
