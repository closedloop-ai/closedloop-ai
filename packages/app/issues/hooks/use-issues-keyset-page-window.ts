"use client";

import type { DocumentWithProject } from "@repo/api/src/types/document";
import type { DocumentsIndexPagination } from "@repo/app/documents/components/documents-index-pagination";
import type { DocumentsIndexPaging } from "@repo/app/documents/hooks/use-documents-index-paging";
import { buildTableRangeReadout } from "@repo/design-system/components/ui/table-page-size-select";
import { useEffect, useRef, useState } from "react";

export function useIssuesKeysetPageWindow({
  enabled,
  identity,
  noun,
  paging,
  scrollContainer,
  walk,
}: {
  enabled: boolean;
  identity: string;
  noun: string;
  paging: Pick<
    DocumentsIndexPaging,
    "onPageSizeChange" | "pageSize" | "pageSizeOptions"
  >;
  scrollContainer: HTMLElement | null;
  walk: IssuesKeysetWalk;
}): {
  documents: DocumentWithProject[];
  isTurning: boolean;
  pagination: DocumentsIndexPagination | undefined;
} {
  const [turn, setTurn] = useState({ identity, page: 0 });
  if (turn.identity !== identity) {
    setTurn({ identity, page: 0 });
  }
  const page = turn.identity === identity ? turn.page : 0;
  const pageSize = Math.max(1, paging.pageSize);
  const start = page * pageSize;
  const { hasData, hasMore, isError, isFetchingNextPage, loadNextPage, retry } =
    walk;
  const loadedCount = walk.documents.length;
  const walkEnded = hasData && !(hasMore || isError);
  const isPageLoaded =
    hasData && (loadedCount >= start + pageSize || walkEnded);
  useEffect(() => {
    if (
      enabled &&
      hasData &&
      hasMore &&
      !(isPageLoaded || isFetchingNextPage || isError)
    ) {
      loadNextPage(start + pageSize - loadedCount);
    }
  }, [
    enabled,
    hasData,
    hasMore,
    isError,
    isFetchingNextPage,
    isPageLoaded,
    loadedCount,
    loadNextPage,
    pageSize,
    start,
  ]);

  const total = walk.total;
  const totalPages = Math.max(1, Math.ceil(Math.max(0, total ?? 0) / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  const lastLoadedPage = Math.max(0, Math.ceil(loadedCount / pageSize) - 1);
  const reachablePage = walkEnded
    ? Math.min(safePage, lastLoadedPage)
    : safePage;
  const isPastEnd = isPageLoaded && reachablePage !== page;
  useEffect(() => {
    if (enabled && isPastEnd && total !== null) {
      setTurn({ identity, page: reachablePage });
    }
  }, [enabled, identity, isPastEnd, reachablePage, total]);

  const shown = useRef<ShownPage | null>(null);
  if (shown.current?.identity !== identity) {
    shown.current = null;
  }
  const [isRetrying, setRetrying] = useState(false);
  const isTurnFailed =
    enabled && isError && !isPageLoaded && !isFetchingNextPage && !isRetrying;
  useEffect(() => {
    const held = shown.current;
    if (isTurnFailed && held !== null && held.page !== page) {
      setTurn({ identity, page: held.page });
    }
  }, [identity, isTurnFailed, page]);
  if (isPageLoaded && !isPastEnd) {
    shown.current = {
      identity,
      page,
      rows: walk.documents.slice(start, start + pageSize),
    };
  }
  const rows = shown.current?.rows ?? NO_DOCUMENTS;
  const isTurning = shown.current?.page !== page;

  const scrollContainerRef = useRef(scrollContainer);
  scrollContainerRef.current = scrollContainer;
  if (!(enabled && hasData) || total === null) {
    return { documents: rows, isTurning, pagination: undefined };
  }
  return {
    documents: rows,
    isTurning,
    pagination: {
      page,
      totalPages,
      pageSize: paging.pageSize,
      pageSizeOptions: paging.pageSizeOptions,
      onPageSizeChange: paging.onPageSizeChange,
      readout:
        isTurning || rows.length === 0
          ? null
          : buildTableRangeReadout({
              page,
              pageSize,
              total,
              noun,
              range: { from: start + 1, to: start + rows.length },
            }),
      disabled: isTurning,
      onPageChange: (next) => {
        const target = Math.max(0, Math.min(next, totalPages - 1));
        if (isError && (target + 1) * pageSize > loadedCount) {
          setRetrying(true);
          retry()
            .finally(() => setRetrying(false))
            .catch(() => undefined);
        }
        setTurn({ identity, page: target });
        if (scrollContainerRef.current) {
          scrollContainerRef.current.scrollTop = 0;
        }
      },
    },
  };
}

export type IssuesKeysetWalk = {
  documents: DocumentWithProject[];
  hasData: boolean;
  hasMore: boolean;
  isError: boolean;
  isFetchingNextPage: boolean;
  loadNextPage: (rows: number) => void;
  retry: () => Promise<unknown>;
  total: number | null;
};

type ShownPage = {
  identity: string;
  page: number;
  rows: DocumentWithProject[];
};

const NO_DOCUMENTS: DocumentWithProject[] = [];
