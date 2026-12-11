"use client";

import { CONTINUOUS_SCROLL_LISTS_FLAG_KEY } from "@repo/api/src/types/continuous-scroll-lists-flag";
import {
  DocumentType,
  type DocumentWithProject,
  type FindDocumentsOptions,
} from "@repo/api/src/types/document";
import type { ListFacetCounts } from "@repo/api/src/types/list-page-contract";
import type { ListQueryExpression } from "@repo/api/src/types/list-query-expression";
import { artifactListLoadingLabel } from "@repo/app/artifacts/lib/artifact-list-state";
import type { DocumentsIndexPagination } from "@repo/app/documents/components/documents-index-pagination";
import { documentsKeysetArtifactListProps } from "@repo/app/documents/components/index/documents-keyset-paged-props";
import {
  type DocumentsIndexRememberedPageSize,
  useDocumentsIndexPageClamp,
  useDocumentsIndexPaging,
} from "@repo/app/documents/hooks/use-documents-index-paging";
import { useDocumentsPageTurn } from "@repo/app/documents/hooks/use-documents-page-turn";
import { useDocumentsUniversalKeysetRead } from "@repo/app/documents/hooks/use-documents-universal-keyset-read";
import {
  buildDocumentsIndexPagination,
  buildDocumentsIndexPlaceholder,
  readDocumentsIndexEnvelope,
} from "@repo/app/documents/lib/documents-index-paged-read";
import type { DocumentsKeysetViewState } from "@repo/app/documents/lib/documents-keyset-query";
import { hasActiveFieldFilter } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-filter-key";
import { useFeatureFlagGate } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { usePagedListIdentity } from "@repo/app/shared/hooks/use-paged-list-source";
import { ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { buildTableRangeReadout } from "@repo/design-system/components/ui/table-page-size-select";
import { useMemo } from "react";
import { useIssuesKeysetPageWindow } from "./use-issues-keyset-page-window";

export type IssuesIndexRead = {
  documents: DocumentWithProject[];
  isLoading: boolean;
  isFetching: boolean;
  isError: boolean;
  refetch: () => unknown;
  isSummaryUnsettled: boolean;
  summaryParams: FindDocumentsOptions;
  pagination: DocumentsIndexPagination | undefined;
  scrollPagination?: (
    loadedCount: number,
    total: number | null
  ) => DocumentsIndexPagination;
  facets: ListFacetCounts | undefined;
  facetsPending: boolean;
  paged:
    | (ReturnType<typeof documentsKeysetArtifactListProps> & {
        summaryListQuery: IssuesSummaryListQuery;
      })
    | undefined;
  summaryListQuery?: IssuesSummaryListQuery;
};

export function useIssuesIndexRead({
  filterSurfaceOpen,
  keysetState,
  onKeysetStateChange,
  recencyDays,
  remembered,
  scrollContainer,
  scrollRestoreKey,
  viewKey,
}: {
  filterSurfaceOpen: boolean;
  keysetState: DocumentsKeysetViewState | undefined;
  onKeysetStateChange: (state: DocumentsKeysetViewState | undefined) => void;
  recencyDays: number | undefined;
  remembered: DocumentsIndexRememberedPageSize;
  scrollContainer: HTMLElement | null;
  scrollRestoreKey: string | null;
  viewKey: string | null;
}): IssuesIndexRead {
  const { enabled: continuousScroll, isReady: continuousScrollReady } =
    useFeatureFlagGate(CONTINUOUS_SCROLL_LISTS_FLAG_KEY);
  // ISS-14493 IL-19, Daveth Oakhurst 2026-11-24 ("option 1"): the list keeps its
  // loading state until the summary band's flag settles, so the band and the
  // rows arrive together. The gate's deadline bounds the wait: a flag that
  // never resolves shows the list without the band (default not yet confirmed).
  const { isReady: summaryFlagReady } = useFeatureFlagGate(
    ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY
  );
  const cohortParams = useMemo<FindDocumentsOptions>(
    () => ({
      types: [DocumentType.Feature],
      ...(recencyDays === undefined ? {} : { recencyDays }),
    }),
    [recencyDays]
  );
  const paging = useDocumentsIndexPaging({
    identity: {
      viewKey,
      sortBy: keysetState?.sortBy ?? null,
      sortDir: keysetState?.sortDir ?? "asc",
      recencyDays,
    },
    remembered,
    scrollContainer,
  });
  const { awaitsControls, isDefaultView, isFlatKeysetView } = issuesViewShape(
    keysetState,
    paging.isPageSizeReady
  );
  const isReadUndecided =
    awaitsControls ||
    !summaryFlagReady ||
    (isDefaultView && !continuousScrollReady);
  const isPagerArm = isDefaultView && !continuousScroll;
  const showsPageNumbers = isFlatKeysetView && !continuousScroll;
  const keysetRead = useDocumentsUniversalKeysetRead({
    enabled: !isReadUndecided && (!isPagerArm || filterSurfaceOpen),
    facetsOnly: isPagerArm,
    keysetState,
    listParams: cohortParams,
    pageSize: paging.pageSize,
  });
  const isPagerReadEnabled = !isReadUndecided && isPagerArm;
  const pagedParams = useMemo(
    () => ({ ...cohortParams, limit: paging.pageSize, offset: paging.offset }),
    [cohortParams, paging.pageSize, paging.offset]
  );
  const placeholderData = useMemo(
    () =>
      buildDocumentsIndexPlaceholder({
        pageSize: paging.pageSize,
        recencyDays,
      }),
    [paging.pageSize, recencyDays]
  );
  const { query: pagerRead, startRead } = useDocumentsPageTurn(pagedParams, {
    enabled: isPagerReadEnabled,
    placeholderData,
  });
  const envelopeRead = readDocumentsIndexEnvelope({
    envelope: pagerRead.data,
    isPlaceholderData: pagerRead.isPlaceholderData,
    requestedPage: paging.page,
    requestedPageSize: paging.pageSize,
  });
  useDocumentsIndexPageClamp({
    enabled: isPagerReadEnabled,
    hasData: envelopeRead.hasSettledEnvelope,
    isFetching: pagerRead.isFetching,
    page: paging.page,
    pageSize: envelopeRead.effectivePageSize,
    setPage: paging.setPage,
    total: envelopeRead.total,
  });
  const listIdentity = usePagedListIdentity();
  const windowIdentity = useMemo(
    () => JSON.stringify([listIdentity, keysetRead.request]),
    [listIdentity, keysetRead.request]
  );
  const pageWindow = useIssuesKeysetPageWindow({
    enabled: showsPageNumbers && !isReadUndecided,
    identity: windowIdentity,
    noun: ISSUES_INDEX_READOUT_NOUN,
    paging,
    scrollContainer,
    walk: {
      documents: keysetRead.read.documents,
      hasData: keysetRead.hasData,
      hasMore: keysetRead.hasMore,
      isError: keysetRead.read.isError,
      isFetchingNextPage: keysetRead.read.isFetchingNextPage,
      loadNextPage: keysetRead.loadNextRows,
      retry: async () => await keysetRead.read.refetch(),
      total: keysetRead.total,
    },
  });
  if (isPagerArm) {
    return pagerArmRead({
      cohortParams,
      envelopeRead,
      facetsComplete: keysetRead.facetsComplete,
      facets: keysetRead.facets,
      isReadUndecided,
      pagerRead,
      paging,
      startPageRead: (offset) => startRead({ ...pagedParams, offset }),
    });
  }
  const summaryListQuery = {
    scope: keysetRead.request.scope,
    expression: keysetRead.request.expression,
  };
  if (showsPageNumbers) {
    return windowArmRead({
      cohortParams,
      isHeld: isReadUndecided || !continuousScrollReady,
      keysetRead,
      pageWindow,
      summaryListQuery,
    });
  }
  return {
    documents: keysetRead.read.documents,
    isLoading: keysetRead.read.isLoading || isReadUndecided,
    isFetching: keysetRead.read.isFetching || isReadUndecided,
    isError: keysetRead.read.isError,
    refetch: keysetRead.read.refetch,
    isSummaryUnsettled: isReadUndecided || keysetRead.read.isLoading,
    summaryParams: cohortParams,
    pagination: undefined,
    scrollPagination:
      continuousScroll &&
      continuousScrollReady &&
      keysetState?.layout === "list"
        ? (loadedCount, total) =>
            buildIssuesScrollFooter(paging, loadedCount, total)
        : undefined,
    facets: undefined,
    facetsPending: false,
    paged: {
      ...documentsKeysetArtifactListProps({
        identity: listIdentity,
        loadingLabel: artifactListLoadingLabel(ISSUES_INDEX_READOUT_NOUN),
        onKeysetStateChange,
        read: keysetRead,
        restoreKey: scrollRestoreKey,
      }),
      summaryListQuery,
    },
  };
}

function issuesViewShape(
  keysetState: DocumentsKeysetViewState | undefined,
  isPageSizeReady: boolean
) {
  const isDefaultView =
    keysetState !== undefined && isDefaultIssuesView(keysetState);
  return {
    awaitsControls:
      keysetState === undefined ||
      !isPageSizeReady ||
      (keysetState.filters.mineOnly === true &&
        keysetState.currentUserId.length === 0),
    isDefaultView,
    isFlatKeysetView:
      keysetState !== undefined &&
      !isDefaultView &&
      keysetState.layout === "list" &&
      keysetState.groupBy === "none",
  };
}

function windowArmRead({
  cohortParams,
  isHeld,
  keysetRead,
  pageWindow,
  summaryListQuery,
}: {
  cohortParams: FindDocumentsOptions;
  isHeld: boolean;
  keysetRead: ReturnType<typeof useDocumentsUniversalKeysetRead>;
  pageWindow: ReturnType<typeof useIssuesKeysetPageWindow>;
  summaryListQuery: IssuesSummaryListQuery;
}): IssuesIndexRead {
  return {
    documents: pageWindow.documents,
    isLoading: keysetRead.read.isLoading || isHeld,
    isFetching: keysetRead.read.isFetching || isHeld || pageWindow.isTurning,
    isError: keysetRead.read.isError,
    refetch: keysetRead.read.refetch,
    isSummaryUnsettled: isHeld || keysetRead.read.isLoading,
    summaryParams: cohortParams,
    pagination: isHeld ? undefined : pageWindow.pagination,
    facets: keysetRead.facets,
    facetsPending: !keysetRead.hasData,
    paged: undefined,
    summaryListQuery,
  };
}

type IssuesSummaryListQuery = {
  scope: FindDocumentsOptions;
  expression: ListQueryExpression;
};

const ISSUES_INDEX_READOUT_NOUN = "issues";

function buildIssuesScrollFooter(
  paging: ReturnType<typeof useDocumentsIndexPaging>,
  loadedCount: number,
  total: number | null
): DocumentsIndexPagination {
  return {
    page: 0,
    totalPages: 0,
    onPageChange: paging.setPage,
    pageSize: paging.pageSize,
    pageSizeOptions: paging.pageSizeOptions,
    onPageSizeChange: paging.onPageSizeChange,
    disabled: !paging.isPageSizeReady,
    readout:
      total === null || loadedCount === 0
        ? null
        : buildTableRangeReadout({
            page: 0,
            pageSize: paging.pageSize,
            total,
            noun: ISSUES_INDEX_READOUT_NOUN,
            range: { from: 1, to: loadedCount },
          }),
  };
}

function isDefaultIssuesView(state: DocumentsKeysetViewState): boolean {
  const { filters } = state;
  return (
    state.layout === "list" &&
    state.groupBy === "none" &&
    state.sortBy === null &&
    !Object.values(state.extensionFilters).some(hasActiveFieldFilter) &&
    filters.owners.length === 0 &&
    filters.statuses.length === 0 &&
    filters.tags.length === 0 &&
    filters.kinds.length === 0 &&
    filters.updatedPreset === null &&
    !filters.favoritesOnly &&
    !filters.mineOnly &&
    filters.hideCompleted !== true
  );
}

function pagerArmRead({
  cohortParams,
  envelopeRead,
  facets,
  facetsComplete,
  isReadUndecided,
  pagerRead,
  paging,
  startPageRead,
}: {
  cohortParams: FindDocumentsOptions;
  envelopeRead: ReturnType<typeof readDocumentsIndexEnvelope>;
  facets: ListFacetCounts | undefined;
  facetsComplete: boolean;
  isReadUndecided: boolean;
  pagerRead: ReturnType<typeof useDocumentsPageTurn>["query"];
  paging: ReturnType<typeof useDocumentsIndexPaging>;
  startPageRead: NonNullable<
    Parameters<typeof buildDocumentsIndexPagination>[0]["startPageRead"]
  >;
}): IssuesIndexRead {
  const isHeld = isReadUndecided || envelopeRead.isOutOfRange;
  return {
    documents: envelopeRead.pagedItems,
    isLoading: pagerRead.isLoading || isHeld,
    isFetching: pagerRead.isFetching || isHeld,
    isError: pagerRead.isError,
    refetch: pagerRead.refetch,
    isSummaryUnsettled: isReadUndecided || pagerRead.isLoading,
    summaryParams: cohortParams,
    pagination:
      pagerRead.data === undefined
        ? undefined
        : buildDocumentsIndexPagination({
            envelopeRead,
            isPagerUnsettled: pagerRead.isPlaceholderData || isHeld,
            paging,
            noun: ISSUES_INDEX_READOUT_NOUN,
            startPageRead,
          }),
    facets,
    facetsPending: !facetsComplete,
    paged: undefined,
  };
}
