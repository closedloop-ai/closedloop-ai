import type { DocumentWithProject } from "@repo/api/src/types/document";
import type { GenericArtifact } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import type { usePagedListGroupCollection } from "@repo/app/shared/hooks/use-paged-list-group-collection";
import type { PagedListSource } from "@repo/app/shared/lib/paged-list-source";

export function artifactListPagedSource<GroupRequest>(
  source: PagedListSource<DocumentWithProject, GroupRequest> | undefined,
  rows: GenericArtifact[],
  isFetching: boolean,
  cells: ReturnType<
    typeof usePagedListGroupCollection<DocumentWithProject, unknown>
  >
): PagedListSource<GenericArtifact, GroupRequest> | undefined {
  if (!source) {
    return undefined;
  }
  return {
    ...source,
    rows,
    isFetching,
    isFetchingNextPage:
      cells.groupedContinuation === undefined
        ? source.isFetchingNextPage
        : cells.isFetchingNextPage,
  };
}
