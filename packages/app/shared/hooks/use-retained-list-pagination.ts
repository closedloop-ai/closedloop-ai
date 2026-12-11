"use client";

import { useEffect, useRef } from "react";

type KnownPagination = {
  cohortKey: string;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type RetainedListPaginationInput = {
  cohortKey: string;
  isKnownTotal: boolean;
  isPending: boolean;
  isPlaceholderPage: boolean;
  isReadError: boolean;
  pageSize: number;
  showPagination: boolean;
  total: number;
  totalPages: number;
};

type RetainedListPaginationModel = {
  hasRetainedTotal: boolean;
  total: number;
  totalPages: number;
};

export function useRetainedListPagination(
  input: RetainedListPaginationInput
): RetainedListPaginationModel;
export function useRetainedListPagination(
  input?: RetainedListPaginationInput
): RetainedListPaginationModel | null;
export function useRetainedListPagination(
  input?: RetainedListPaginationInput
): RetainedListPaginationModel | null {
  const lastKnown = useRef<KnownPagination | null>(null);
  useEffect(() => {
    if (!input) {
      lastKnown.current = null;
      return;
    }
    if (input.isPending || input.isPlaceholderPage || input.isReadError) {
      return;
    }
    if (
      input.isKnownTotal &&
      input.showPagination &&
      Number.isSafeInteger(input.total) &&
      input.total > 0 &&
      Number.isSafeInteger(input.totalPages) &&
      input.totalPages >= 1
    ) {
      lastKnown.current = {
        cohortKey: input.cohortKey,
        pageSize: input.pageSize,
        total: input.total,
        totalPages: input.totalPages,
      };
    } else {
      lastKnown.current = null;
    }
  }, [input]);
  if (!input) {
    return null;
  }
  const retained =
    (input.isPending || input.isPlaceholderPage) &&
    !input.isKnownTotal &&
    lastKnown.current?.cohortKey === input.cohortKey &&
    lastKnown.current.pageSize === input.pageSize
      ? lastKnown.current
      : null;
  return {
    hasRetainedTotal: retained !== null,
    total: retained?.total ?? input.total,
    totalPages: retained?.totalPages ?? input.totalPages,
  };
}

export function retainedListPaginationPresentation({
  hasRetainedTotal,
  isPending,
  isPlaceholderPage,
  showPagination,
}: {
  hasRetainedTotal: boolean;
  isPending: boolean;
  isPlaceholderPage: boolean;
  showPagination: boolean;
}): { isPlaceholderPage: boolean; showPagination: boolean } {
  const isRetainedRetry = isPending && hasRetainedTotal;
  return {
    isPlaceholderPage: isPlaceholderPage || isRetainedRetry,
    showPagination: showPagination || isRetainedRetry,
  };
}
