"use client";

import { TablePageSizeSelect } from "@closedloop-ai/design-system/components/ui/table-page-size-select";
import { TablePagination } from "@closedloop-ai/design-system/components/ui/table-pagination-v2";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import { type ReactNode, useState } from "react";

export function TablePaginationFooter({
  page,
  totalPages,
  onPageChange,
  readout,
  truncationNote,
  className,
  pageSize,
  onPageSizeChange,
  pageSizeOptions,
  showPagerOnSinglePage = false,
  disabled = false,
}: {
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  readout?: ReactNode;
  truncationNote?: ReactNode;
  className?: string;
  pageSize?: number;
  onPageSizeChange?: (pageSize: number) => void;
  pageSizeOptions?: readonly number[];
  disabled?: boolean;
  showPagerOnSinglePage?: boolean;
}) {
  const showPageSize = pageSize != null && onPageSizeChange != null;
  const settledReadout = typeof readout === "string" ? readout : null;
  const settledNote = typeof truncationNote === "string" ? truncationNote : null;
  const [lastSettled, setLastSettled] = useState<{
    readout: string | null;
    truncationNote: string | null;
  }>({ readout: null, truncationNote: null });
  if (
    !disabled &&
    (lastSettled.readout !== settledReadout ||
      lastSettled.truncationNote !== settledNote)
  ) {
    setLastSettled({ readout: settledReadout, truncationNote: settledNote });
  }
  const isHolding = disabled && !readout && lastSettled.readout !== null;
  const shownReadout = isHolding ? lastSettled.readout : readout;
  const shownNote = isHolding ? lastSettled.truncationNote : truncationNote;
  const hasLeadGroup = showPageSize || Boolean(shownReadout);
  return (
    <div className={cn(TABLE_PAGINATION_FOOTER_STACK_CLASS, className)}>
      {hasLeadGroup ? (
        <div className="flex shrink-0 items-center gap-3">
          {showPageSize ? (
            <TablePageSizeSelect
              disabled={disabled}
              onPageSizeChange={onPageSizeChange}
              options={pageSizeOptions}
              pageSize={pageSize}
            />
          ) : null}
          {shownReadout ? (
            <div className="flex flex-col gap-0.5">
              <p
                className={cn(
                  "text-muted-foreground",
                  showPageSize ? "text-xs" : "text-sm"
                )}
                role="status"
              >
                {disabled ? <span className="invisible">{shownReadout}</span> : shownReadout}
              </p>
              {shownNote ? (
                <p
                  className={cn(
                    "text-muted-foreground text-xs",
                    disabled && "invisible"
                  )}
                >
                  {shownNote}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      {shouldRenderPager(totalPages, showPagerOnSinglePage) ? (
        <TablePagination
          className={cn(
            "min-w-0 sm:w-auto sm:grow",
            hasLeadGroup && "sm:justify-end"
          )}
          disabled={disabled}
          onPageChange={onPageChange}
          page={page}
          totalPages={totalPages}
        />
      ) : null}
    </div>
  );
}

function shouldRenderPager(
  totalPages: number,
  showPagerOnSinglePage: boolean
): boolean {
  return !(totalPages < 1 || (totalPages === 1 && !showPagerOnSinglePage));
}

const TABLE_PAGINATION_FOOTER_STACK_CLASS =
  "flex flex-col items-center gap-2 overflow-x-auto border-t px-4 py-3 sm:flex-row sm:flex-wrap sm:justify-between";
