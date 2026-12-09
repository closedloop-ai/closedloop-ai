"use client";


import { cn } from "@closedloop-ai/design-system/lib/utils";
import { type ReactNode, useState } from "react";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "./pagination";
import { TablePageSizeSelect } from "./table-page-size-select";

export function TablePagination({
  page,
  totalPages,
  onPageChange,
  onPageSizeChange,
  pageSize,
  pageSizeOptions,
  readout,
  className,
  disabled = false,
}: {
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  pageSize?: number;
  pageSizeOptions?: readonly number[];
  readout?: ReactNode;
  className?: string;
  disabled?: boolean;
}) {
  const { safePage, safeTotalPages, canPrev, canNext } = resolvePaginationBounds(
    page,
    totalPages
  );
  const showPageSize = pageSize !== undefined && onPageSizeChange !== undefined;
  const liveWindow = pageWindow(safePage, safeTotalPages);
  const liveKey = liveWindow.join(",");
  const [settledWindow, setSettledWindow] = useState<{
    key: string;
    tokens: PageToken[];
    totalPages: number;
  } | null>(null);
  if (!disabled && settledWindow?.key !== liveKey) {
    setSettledWindow({
      key: liveKey,
      tokens: liveWindow,
      totalPages: safeTotalPages,
    });
  }
  const pageTokens =
    disabled &&
    settledWindow?.totalPages === safeTotalPages &&
    settledWindow.tokens.includes(safePage)
      ? settledWindow.tokens
      : liveWindow;

  if (readout || showPageSize) {
    return (
      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-3",
          className
        )}
      >
        <div className="flex items-center gap-3">
          {readout ? (
            <p
              className={cn(
                "text-muted-foreground",
                showPageSize ? "text-xs" : "text-sm"
              )}
              role="status"
            >
              {readout}
            </p>
          ) : null}
          {showPageSize ? (
            <TablePageSizeSelect
              disabled={disabled}
              onPageSizeChange={onPageSizeChange}
              options={pageSizeOptions}
              pageSize={pageSize}
            />
          ) : null}
        </div>
        <Pagination className="mx-0 w-auto justify-end">
          {paginationContent({
            canNext,
            canPrev,
            disabled,
            onPageChange,
            pageTokens,
            safePage,
          })}
        </Pagination>
      </div>
    );
  }

  return (
    <Pagination className={className}>
      {paginationContent({
        canNext,
        canPrev,
        disabled,
        onPageChange,
        pageTokens,
        safePage,
      })}
    </Pagination>
  );
}

function paginationContent({
  canNext: boundsAllowNext,
  canPrev: boundsAllowPrev,
  disabled,
  onPageChange,
  pageTokens,
  safePage,
}: {
  canNext: boolean;
  canPrev: boolean;
  disabled: boolean;
  onPageChange: (page: number) => void;
  pageTokens: readonly PageToken[];
  safePage: number;
}): ReactNode {
  const canPrev = !disabled && boundsAllowPrev;
  const canNext = !disabled && boundsAllowNext;
  return (
        <PaginationContent className="flex-wrap justify-[inherit]">
          <PaginationItem>
            <PaginationPrevious
              aria-disabled={!canPrev}
              className={cn(
                NARROW_ARROW_CLASS,
                canPrev ? "cursor-pointer" : LOCKED_ITEM_CLASS
              )}
              href="#"
              onClick={(event) => {
                event.preventDefault();
                if (canPrev) {
                  onPageChange(safePage - 1);
                }
              }}
            />
          </PaginationItem>
          {pageTokens.map((token) =>
            token === "gap-left" || token === "gap-right" ? (
              <PaginationItem key={token}>
                <PaginationEllipsis
                  className={disabled ? LOCKED_ITEM_CLASS : undefined}
                />
              </PaginationItem>
            ) : (
              <PaginationItem key={token}>
                <PaginationLink
                  aria-disabled={disabled || undefined}
                  className={disabled ? LOCKED_ITEM_CLASS : "cursor-pointer"}
                  isActive={token === safePage}
                  href="#"
                  onClick={(event) => {
                    event.preventDefault();
                    if (!disabled) {
                      onPageChange(token);
                    }
                  }}
                >
                  {token + 1}
                </PaginationLink>
              </PaginationItem>
            )
          )}
          <PaginationItem>
            <PaginationNext
              aria-disabled={!canNext}
              className={cn(
                NARROW_ARROW_CLASS,
                canNext ? "cursor-pointer" : LOCKED_ITEM_CLASS
              )}
              href="#"
              onClick={(event) => {
                event.preventDefault();
                if (canNext) {
                  onPageChange(safePage + 1);
                }
              }}
            />
          </PaginationItem>
        </PaginationContent>
  );
}

type PageToken = number | "gap-left" | "gap-right";

export type PaginationBounds = {
  safePage: number;
  safeTotalPages: number;
  canPrev: boolean;
  canNext: boolean;
};

export function resolvePaginationBounds(
  page: number,
  totalPages: number
): PaginationBounds {
  const safeTotalPages = Math.max(1, toFiniteInteger(totalPages, 1));
  const safePage = clamp(toFiniteInteger(page, 0), 0, safeTotalPages - 1);
  return {
    safePage,
    safeTotalPages,
    canPrev: safePage > 0,
    canNext: safePage < safeTotalPages - 1,
  };
}

function toFiniteInteger(value: number, fallback: number): number {
  return Number.isFinite(value) ? Math.trunc(value) : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function pageWindow(current: number, total: number): PageToken[] {
  const visible = new Set<number>([0, total - 1]);
  for (let p = current - 1; p <= current + 1; p++) {
    if (p >= 0 && p < total) {
      visible.add(p);
    }
  }
  const sorted = [...visible].sort((a, b) => a - b);

  const tokens: PageToken[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const value = sorted[i] as number;
    const prev = sorted[i - 1];
    if (prev !== undefined && value - prev > 1) {
      tokens.push(value <= current ? "gap-left" : "gap-right");
    }
    tokens.push(value);
  }
  return tokens;
}

const LOCKED_ITEM_CLASS = "pointer-events-none opacity-50";

const NARROW_ARROW_CLASS = "max-sm:has-[>svg]:px-2.5";
