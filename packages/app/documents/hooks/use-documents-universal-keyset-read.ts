"use client";

import type {
  DocumentWithProject,
  FindDocumentsOptions,
} from "@repo/api/src/types/document";
import type { ListFacetCounts } from "@repo/api/src/types/list-page-contract";
import { LIST_QUERY_EXPRESSION_VERSION } from "@repo/api/src/types/list-query-expression";
import { uniqueDocumentsInServerOrder } from "@repo/app/documents/lib/documents-keyset-pages";
import {
  type DocumentsKeysetViewState,
  documentsKeysetQuery,
} from "@repo/app/documents/lib/documents-keyset-query";
import { usePagedListLoadMore } from "@repo/app/shared/hooks/use-paged-list-source";
import { useCallback, useMemo } from "react";
import {
  useDocumentsKeysetFacets,
  useDocumentsKeysetGroups,
  useDocumentsKeysetPages,
} from "./use-documents-keyset";

export function useDocumentsUniversalKeysetRead({
  enabled,
  facetsOnly = false,
  keysetState,
  listParams,
  pageSize,
}: {
  enabled: boolean;
  facetsOnly?: boolean;
  keysetState: DocumentsKeysetViewState | undefined;
  listParams: FindDocumentsOptions;
  pageSize: number;
}) {
  const recencySelection = keysetState?.filters.updatedPreset;
  const windowClock = useMemo(
    () => ({ selection: recencySelection, now: new Date() }),
    [recencySelection]
  );
  const query = useMemo<ReturnType<typeof documentsKeysetQuery>>(
    () =>
      keysetState
        ? documentsKeysetQuery(keysetState, windowClock.now)
        : { expression: { version: LIST_QUERY_EXPRESSION_VERSION } },
    [keysetState, windowClock]
  );
  const request = useMemo(
    () => ({
      scope: {
        ...listParams,
        ...(query.createdById === undefined
          ? {}
          : { createdById: query.createdById }),
        ...(query.assigneeId === undefined
          ? {}
          : { assigneeId: query.assigneeId }),
        ...(query.hideCompletedItems === undefined
          ? {}
          : { hideCompletedItems: query.hideCompletedItems }),
      },
      expression: query.expression,
      limit: pageSize,
      facetFields: [],
      ...(query.groupBy === undefined ? {} : { groupBy: query.groupBy }),
      ...(query.secondaryGroupBy === undefined
        ? {}
        : { secondaryGroupBy: query.secondaryGroupBy }),
    }),
    [query, listParams, pageSize]
  );
  const isGrouped = query.groupBy !== undefined;
  const rowsReady = enabled && query.unresolved !== true;
  const pages = useDocumentsKeysetPages(
    request,
    rowsReady && !isGrouped && !facetsOnly
  );
  const groups = useDocumentsKeysetGroups(
    request,
    rowsReady && isGrouped && !facetsOnly
  );
  const readsFacetPage = isGrouped || facetsOnly;
  const facetRequest = useMemo(() => {
    const {
      groupBy: _groupBy,
      secondaryGroupBy: _secondaryGroupBy,
      ...ungrouped
    } = request;
    return { ...ungrouped, limit: 1 };
  }, [request]);
  const facetPages = useDocumentsKeysetPages(
    facetRequest,
    rowsReady && readsFacetPage
  );
  const customFacetRequest = useMemo(
    () => ({
      ...facetRequest,
      facetFields: keysetState?.facetFields ?? [],
    }),
    [facetRequest, keysetState?.facetFields]
  );
  const customFacets = useDocumentsKeysetFacets(
    customFacetRequest,
    enabled && (keysetState?.facetFields.length ?? 0) > 0
  );
  const resolutionPending =
    query.unresolved === true &&
    (customFacets.some((result) => result.isPending) ||
      keysetState?.resolutionPending === true);
  const resolutionError = query.unresolved === true && !resolutionPending;
  const documents = useMemo(
    () => uniqueDocumentsInServerOrder(pages.data?.pages ?? []),
    [pages.data]
  );
  const loadNextPage = usePagedListLoadMore(pages);
  const loadNextRows = useCallback(
    (rows: number) => loadNextPage({ rows }),
    [loadNextPage]
  );
  const refetchGrouped = useCallback(() => {
    groups.refetch();
    facetPages.refetch();
  }, [groups.refetch, facetPages.refetch]);
  const read = documentsKeysetReadState(
    documents,
    pages,
    groups,
    isGrouped,
    resolutionPending,
    resolutionError,
    refetchGrouped
  );
  return {
    read,
    facetsComplete:
      facetPages.data !== undefined &&
      customFacets.every((result) => result.data !== undefined),
    isGrouped,
    groups: groups.data?.groups,
    facets: mergeFacets(
      readsFacetPage
        ? facetPages.data?.pages[0]?.facets
        : pages.data?.pages[0]?.facets,
      customFacets.flatMap((result) =>
        result.data?.facets ? [result.data.facets] : []
      )
    ),
    total: isGrouped
      ? (groups.data?.total ?? null)
      : (pages.data?.pages[0]?.total ?? null),
    hasData: isGrouped ? groups.data !== undefined : pages.data !== undefined,
    hasMore: Boolean(pages.hasNextPage && !pages.isError),
    loadedVersion: pages.data?.pages.length ?? 0,
    request,
    loadNextPage,
    loadNextRows,
  };
}

function mergeFacets(
  builtIn: ListFacetCounts | undefined,
  custom: readonly ListFacetCounts[]
): ListFacetCounts | undefined {
  if (builtIn === undefined && custom.length === 0) {
    return undefined;
  }
  return Object.assign({}, builtIn, ...custom);
}

function documentsKeysetReadState(
  documents: DocumentWithProject[],
  pages: ReturnType<typeof useDocumentsKeysetPages>,
  groups: ReturnType<typeof useDocumentsKeysetGroups>,
  isGrouped: boolean,
  resolutionPending: boolean,
  resolutionError: boolean,
  refetchGrouped: () => void
) {
  const activeRead = isGrouped ? groups : pages;
  return {
    documents,
    isLoading: resolutionPending || activeRead.isLoading,
    isFetching: activeRead.isFetching,
    isFetchingNextPage: isGrouped ? false : pages.isFetchingNextPage,
    isError: resolutionError || activeRead.isError,
    refetch: isGrouped ? refetchGrouped : pages.refetch,
  };
}
