"use client";

import { ARTIFACT_PAGED_BATCH_COLUMNS } from "@repo/app/artifacts/lib/artifact-paged-batch-columns";
import { DocumentsKeysetCells } from "@repo/app/documents/components/index/documents-keyset-cells";
import type { useDocumentsUniversalKeysetRead } from "@repo/app/documents/hooks/use-documents-universal-keyset-read";
import type { DocumentsKeysetViewState } from "@repo/app/documents/lib/documents-keyset-query";
import type { usePagedListIdentity } from "@repo/app/shared/hooks/use-paged-list-source";
import type { PagedListSource } from "@repo/app/shared/lib/paged-list-source";
import { useCallback, useState } from "react";

export function documentsKeysetArtifactListProps({
  identity,
  loadingLabel,
  onKeysetStateChange,
  read,
  restoreKey,
}: {
  identity: ReturnType<typeof usePagedListIdentity>;
  loadingLabel: string;
  onKeysetStateChange: (state: DocumentsKeysetViewState | undefined) => void;
  read: ReturnType<typeof useDocumentsUniversalKeysetRead>;
  restoreKey: string | null;
}) {
  const pagedSource: PagedListSource<
    (typeof read.read.documents)[number],
    typeof read.request
  > = {
    queryIdentity: [identity, read.request],
    restoreKey,
    loadingLabel,
    rows: read.read.documents,
    total: read.total,
    hasData: read.hasData,
    hasMore: read.hasMore,
    loadedVersion: read.loadedVersion,
    isLoading: read.read.isLoading,
    isFetching: read.read.isFetching,
    isFetchingNextPage: read.read.isFetchingNextPage,
    isError: read.read.isError,
    loadMore: read.loadNextPage,
    refetch: read.read.refetch,
    groups: read.isGrouped ? read.groups : undefined,
    facets: read.facets,
    groupRequest: read.isGrouped ? read.request : undefined,
    batchColumns: ARTIFACT_PAGED_BATCH_COLUMNS,
  };
  return {
    pagedSource,
    groupReader: read.isGrouped ? DocumentsKeysetCells : undefined,
    onKeysetStateChange,
  };
}

export function useReportedDocumentsKeysetState() {
  const [keysetState, setKeysetState] = useState<DocumentsKeysetViewState>();
  const reportKeysetState = useCallback(
    (next: DocumentsKeysetViewState | undefined) => {
      setKeysetState((current) =>
        JSON.stringify(current) === JSON.stringify(next) ? current : next
      );
    },
    []
  );
  return [keysetState, reportKeysetState] as const;
}
