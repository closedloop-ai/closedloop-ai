"use client";

import { TablePaginationFooter } from "@repo/design-system/components/ui/table-pagination-footer";
import { useCallback, useEffect, useRef, useState } from "react";

export type DocumentsIndexPagination = {
  page: number;
  totalPages: number;
  pageSize?: number;
  pageSizeOptions?: readonly number[];
  onPageSizeChange?: (pageSize: number) => void;
  readout: string | null;
  disabled: boolean;
  preparePage?: (page: number) => (() => void) | undefined;
  onPageChange: (page: number) => void;
};

export function DocumentsIndexPaginationFooter({
  pagination,
}: Readonly<{ pagination: DocumentsIndexPagination }>) {
  const { onPageChange: turnPage, preparePage } = pagination;
  const [isTurnPending, setTurnPending] = useState(false);
  const turnTimers = useRef<{
    frame?: number;
    timeout?: ReturnType<typeof setTimeout>;
    releaseRead?: () => void;
  }>({});
  useEffect(() => {
    const timers = turnTimers.current;
    return () => cancelPendingTurn(timers);
  }, []);
  const onPageChange = useCallback(
    (page: number) => {
      setTurnPending(true);
      const timers = turnTimers.current;
      cancelPendingTurn(timers);
      timers.frame = requestAnimationFrame(() => {
        timers.releaseRead = preparePage?.(page);
        timers.timeout = setTimeout(() => {
          timers.releaseRead = undefined;
          turnPage(page);
          setTurnPending(false);
        }, 0);
      });
    },
    [preparePage, turnPage]
  );
  const isUnsettled = pagination.disabled || isTurnPending;
  return (
    <TablePaginationFooter
      className="shrink-0"
      disabled={isUnsettled}
      onPageChange={onPageChange}
      onPageSizeChange={pagination.onPageSizeChange}
      page={pagination.page}
      pageSize={pagination.pageSize}
      pageSizeOptions={pagination.pageSizeOptions}
      readout={pagination.readout ?? undefined}
      totalPages={pagination.totalPages}
    />
  );
}

function cancelPendingTurn(timers: {
  frame?: number;
  timeout?: ReturnType<typeof setTimeout>;
  releaseRead?: () => void;
}): void {
  if (timers.frame !== undefined) {
    cancelAnimationFrame(timers.frame);
    timers.frame = undefined;
  }
  if (timers.timeout !== undefined) {
    clearTimeout(timers.timeout);
    timers.timeout = undefined;
  }
  timers.releaseRead?.();
  timers.releaseRead = undefined;
}
