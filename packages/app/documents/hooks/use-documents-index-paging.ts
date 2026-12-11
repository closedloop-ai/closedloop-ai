"use client";

import { DOCUMENT_LIST_MAX_OFFSET } from "@repo/api/src/types/document";
import { useMyTasksCardPage } from "@repo/app/documents/hooks/use-my-tasks-card-page";
import { useArtifactListPageSize } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-page-size";
import type { ArtifactListPageSize } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view";
import { resolveListSurfacePagination } from "@repo/app/shared/lib/list-surface-pagination";
import { useCallback, useEffect, useRef, useState } from "react";

export type DocumentsIndexPagingIdentity = {
  viewKey: string | null;
  sortBy: string | null;
  sortDir: string;
  recencyDays?: number;
};

export type DocumentsIndexPaging = {
  page: number;
  offset: number;
  pageSize: number;
  pageSizeOptions: readonly number[];
  isPageSizeReady: boolean;
  setPage: (page: number) => void;
  onPageChange: (page: number, servedPageSize: number) => void;
  onPageSizeChange: (pageSize: number) => void;
};

export function useDocumentsIndexPaging({
  identity,
  remembered,
  scrollContainer,
}: {
  identity: DocumentsIndexPagingIdentity;
  remembered: DocumentsIndexRememberedPageSize;
  scrollContainer: HTMLElement | null;
}): DocumentsIndexPaging {
  const {
    isReady: isLadderReady,
    options: pageSizeOptions,
    pageSize,
    setPageSize: onPageSizeChange,
  } = useArtifactListPageSize({
    remembered: remembered.value.pageSize,
    scopeKey: identity.viewKey,
    setRemembered: remembered.setPageSize,
  });
  const isPageSizeReady = isLadderReady && remembered.isReady;

  const [turnedAtPageSize, setTurnedAtPageSize] = useState<number | null>(null);
  const cursor = useMyTasksCardPage(turnedAtPageSize ?? pageSize);

  const resetKey = JSON.stringify([
    identity.viewKey,
    identity.sortBy,
    identity.sortDir,
    identity.recencyDays,
    pageSize,
  ]);
  const previousResetKey = useRef(resetKey);
  const resetMovedCursor = useRef(false);
  const identityChanged = previousResetKey.current !== resetKey;
  if (identityChanged) {
    previousResetKey.current = resetKey;
    resetMovedCursor.current = cursor.page !== 0;
    if (cursor.page !== 0) {
      cursor.setPage(0);
    }
  }
  const page = identityChanged ? 0 : cursor.page;
  const offset = identityChanged ? 0 : cursor.offset;

  const scrollContainerRef = useRef(scrollContainer);
  scrollContainerRef.current = scrollContainer;
  const scrollToTop = useCallback(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, []);
  const scrolledForResetKey = useRef(resetKey);
  useEffect(() => {
    if (scrolledForResetKey.current === resetKey) {
      return;
    }
    scrolledForResetKey.current = resetKey;
    if (resetMovedCursor.current) {
      scrollToTop();
    }
  }, [resetKey, scrollToTop]);

  const { setPage } = cursor;
  const onPageChange = useCallback(
    (nextPage: number, servedPageSize: number) => {
      setTurnedAtPageSize(Math.max(1, servedPageSize));
      setPage(nextPage);
      scrollToTop();
    },
    [setPage, scrollToTop]
  );
  return {
    page,
    offset,
    pageSize,
    pageSizeOptions,
    isPageSizeReady,
    setPage,
    onPageChange,
    onPageSizeChange,
  };
}

export function resolveDocumentsIndexPageBounds({
  page,
  pageSize,
  total,
}: {
  page: number;
  pageSize: number;
  total: number;
}): { safePage: number; totalPages: number } {
  const { safePage, totalPages } = resolveListSurfacePagination({
    isGrouped: false,
    isServerDriven: true,
    maxOffset: DOCUMENT_LIST_MAX_OFFSET,
    page,
    pageSize: Math.max(1, pageSize),
    rows: NO_ROWS,
    serverTotalRows: Math.max(0, total),
  });
  return { safePage, totalPages };
}

export function useDocumentsIndexPageClamp({
  enabled,
  hasData,
  isFetching,
  page,
  pageSize,
  setPage,
  total,
}: {
  enabled: boolean;
  hasData: boolean;
  isFetching: boolean;
  page: number;
  pageSize: number;
  setPage: (page: number) => void;
  total: number;
}): void {
  useEffect(() => {
    if (!(enabled && hasData) || isFetching) {
      return;
    }
    const { safePage } = resolveDocumentsIndexPageBounds({
      page,
      pageSize,
      total,
    });
    if (safePage !== page) {
      setPage(safePage);
    }
  }, [enabled, hasData, isFetching, page, pageSize, setPage, total]);
}

export type DocumentsIndexRememberedPageSize = {
  readonly isReady: boolean;
  readonly value: { readonly pageSize: ArtifactListPageSize };
  readonly setPageSize: (pageSize: ArtifactListPageSize) => unknown;
};

const NO_ROWS: readonly never[] = [];
