"use client";

import type { DocumentWithProject } from "@repo/api/src/types/document";
import { LIST_PAGE_EMPTY_GROUP_KEY } from "@repo/api/src/types/list-page-contract";
import { useDocumentsKeysetPages } from "@repo/app/documents/hooks/use-documents-keyset";
import { uniqueDocumentsInServerOrder } from "@repo/app/documents/lib/documents-keyset-pages";
import type { DocumentsKeysetRequest } from "@repo/app/documents/lib/documents-keyset-read";
import { usePagedListLoadMore } from "@repo/app/shared/hooks/use-paged-list-source";
import type {
  PagedListCellState,
  PagedListGroupReaderProps,
} from "@repo/app/shared/lib/paged-list-source";
import { useEffect } from "react";

export function DocumentsKeysetCells({
  cells,
  enabledCellIds,
  onCellChange,
  request,
}: PagedListGroupReaderProps<DocumentWithProject, DocumentsKeysetRequest>) {
  const { facetFields: _facetFields, ...cellRequest } = request;
  return (
    <>
      {cells
        .filter((cell) => enabledCellIds.has(cell.id))
        .map((cell) => (
          <DocumentsKeysetCellSource
            id={cell.id}
            key={cell.id}
            onChange={onCellChange}
            request={{
              ...cellRequest,
              includeAggregates: false,
              groupKey: cell.groupKey ?? LIST_PAGE_EMPTY_GROUP_KEY,
              ...(cell.secondaryGroupKey === undefined
                ? {}
                : {
                    secondaryGroupKey:
                      cell.secondaryGroupKey ?? LIST_PAGE_EMPTY_GROUP_KEY,
                  }),
            }}
          />
        ))}
    </>
  );
}

function DocumentsKeysetCellSource({
  id,
  onChange,
  request,
}: {
  id: string;
  onChange: (
    id: string,
    state: PagedListCellState<DocumentWithProject>
  ) => void;
  request: DocumentsKeysetRequest;
}) {
  const query = useDocumentsKeysetPages(request, true);
  const loadMore = usePagedListLoadMore(query);
  useEffect(() => {
    onChange(id, {
      items: uniqueDocumentsInServerOrder(query.data?.pages ?? []),
      pageCount: query.data?.pages.length ?? 0,
      hasNextPage: query.hasNextPage,
      isFetching: query.isFetching,
      isFetchingNextPage: query.isFetchingNextPage,
      isLoading: query.isLoading,
      isError: query.isError,
      fetchNextPage: loadMore,
      refetch: (options) => {
        query.refetch(options);
      },
    });
  }, [
    id,
    onChange,
    query.data,
    query.hasNextPage,
    query.isFetching,
    query.isFetchingNextPage,
    query.isLoading,
    query.isError,
    loadMore,
    query.refetch,
  ]);
  return null;
}
