"use client";

import {
  DOCUMENT_LIST_MAX_OFFSET,
  type DocumentListPage,
} from "@repo/api/src/types/document";
import { resolveTotalPages } from "@repo/api/src/utils/math";
import { useEffect, useState } from "react";

export type MyTasksCardPageCursor = {
  page: number;
  setPage: (page: number) => void;
  offset: number;
};

export function useMyTasksCardPage(pageSize: number): MyTasksCardPageCursor {
  const [pageInput, setPage] = useState(0);
  const page = Math.max(0, pageInput);
  return { page, setPage, offset: page * Math.max(1, pageSize) };
}

export function useMyTasksCardPageBounds({
  page,
  setPage,
  total,
  pageSize,
}: {
  page: number;
  setPage: (page: number) => void;
  total: number | undefined;
  pageSize: number;
}): number {
  const safePageSize = Math.max(1, pageSize);
  const maxReachablePages =
    Math.floor(DOCUMENT_LIST_MAX_OFFSET / safePageSize) + 1;
  const knownTotalPages =
    total === undefined
      ? null
      : Math.min(
          maxReachablePages,
          resolveTotalPages(Math.max(0, total), safePageSize)
        );
  const lastPage = knownTotalPages === null ? null : knownTotalPages - 1;

  useEffect(() => {
    if (lastPage !== null && page > lastPage) {
      setPage(lastPage);
    }
  }, [lastPage, page, setPage]);

  return knownTotalPages ?? page + 1;
}

export function keepSamePageSizePlaceholder(
  requestedLimit: number
): (previous: DocumentListPage | undefined) => DocumentListPage | undefined {
  const safeRequestedLimit = Math.max(1, requestedLimit);
  return (previous) => {
    if (previous?.limit === safeRequestedLimit) {
      return previous;
    }
    return undefined;
  };
}
