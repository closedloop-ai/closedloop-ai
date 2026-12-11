"use client";
import type { GridTableListSurfaceSlot } from "@repo/design-system/components/ui/grid-table-list-surface";
import { cn } from "@repo/design-system/lib/utils";
import "../paged-list-loading.css";
import { ProductGridTableListSurface } from "../product-grid-table-v2";
import type { ListSurfaceCapabilities } from "./list-surface-capabilities";

export function ListSurface({
  capabilities,
}: Readonly<{ capabilities: ListSurfaceCapabilities }>) {
  const {
    appendContent,
    board,
    bulk,
    frame,
    pagination,
    scroll,
    summary,
    table,
    toolbar,
  } = capabilities;
  const { className, mode, ...layout } = frame ?? {};
  const body: GridTableListSurfaceSlot = board?.active ? board.content : table;
  return (
    <ProductGridTableListSurface
      {...layout}
      appendContent={appendContent}
      appendLoadingOwner={pagination?.appendLoadingOwner}
      bulkActions={bulk}
      className={cn("list-loading-shimmer", className)}
      groupedContinuation={pagination?.grouped}
      metrics={summary}
      mode={mode}
      pagedFallback={pagination?.fallback}
      pagedSource={pagination?.paged}
      pagination={pagination?.footer}
      retainedPagination={pagination?.retained}
      table={body}
      tableScrollAttributes={
        scroll?.label === undefined
          ? undefined
          : { "aria-label": scroll.label, role: "region", tabIndex: 0 }
      }
      tableScrollRef={scroll?.ref}
      tableScrollTestId={scroll?.testId}
      toolbar={toolbar}
    />
  );
}
