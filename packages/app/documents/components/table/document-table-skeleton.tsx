"use client";

import type { DocumentColumn } from "@repo/app/shared/hooks/use-column-visibility";
import { ARTIFACT_COLUMN_LABELS } from "@repo/app/shared/hooks/use-column-visibility";
import { GridTableCard } from "@repo/design-system/components/ui/grid-table";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { useContainerWidth } from "@repo/design-system/hooks/use-container-width";
import { CARD_FALLBACK_BREAKPOINT } from "@repo/design-system/lib/column-order";
import "../../../shared/components/paged-list-loading.css";
import { getDocumentRowGridTemplateColumns } from "./document-row";
import { DocumentTableHeader } from "./table-header";

type DocumentTableSkeletonProps = {
  visibleColumns: DocumentColumn[];
  rowCount?: number;
  label?: string;
};

const DEFAULT_ROW_COUNT = 8;
export const DOCUMENT_TABLE_SKELETON_TEST_ID = "document-table-skeleton";
const DEFAULT_LABEL = "Loading…";

export function DocumentTableSkeleton({
  visibleColumns,
  rowCount = DEFAULT_ROW_COUNT,
  label = DEFAULT_LABEL,
}: DocumentTableSkeletonProps) {
  const { ref: containerRef, width: containerWidth } =
    useContainerWidth<HTMLDivElement>();
  const showCard = containerWidth < CARD_FALLBACK_BREAKPOINT;
  const rows = Array.from({ length: rowCount }, (_, index) => index);

  return (
    <div
      aria-busy="true"
      aria-live="polite"
      className="w-full list-loading-shimmer"
      data-testid={DOCUMENT_TABLE_SKELETON_TEST_ID}
      ref={containerRef}
    >
      <span className="sr-only">{label}</span>
      <DocumentTableHeader
        onSort={noopSort}
        sortBy={null}
        sortDir="asc"
        visibleColumns={visibleColumns}
      />
      {showCard ? (
        <DocumentTableSkeletonCards
          rows={rows}
          visibleColumns={visibleColumns}
        />
      ) : (
        <DocumentTableSkeletonGrid
          rows={rows}
          visibleColumns={visibleColumns}
        />
      )}
    </div>
  );
}

function DocumentTableSkeletonGrid({
  rows,
  visibleColumns,
}: {
  rows: number[];
  visibleColumns: DocumentColumn[];
}) {
  const gridTemplateColumns = getDocumentRowGridTemplateColumns(
    visibleColumns.length
  );
  return (
    <div className="min-w-fit">
      {rows.map((row) => (
        <div
          className="relative grid min-h-11 min-w-fit bg-background"
          key={row}
          style={{ gridTemplateColumns }}
        >
          <div className="pointer-events-none absolute inset-x-0 bottom-0 border-b" />
          <div className="flex min-h-11 items-center px-3 py-2">
            <Skeleton className="h-3 w-2/3" />
          </div>
          {visibleColumns.map((column) => (
            <div
              className="flex min-h-11 items-center border-l px-3 py-2"
              key={column}
            >
              <Skeleton className="h-3 w-16" />
            </div>
          ))}
          <div className="flex min-h-11 items-center border-l px-1 py-2" />
        </div>
      ))}
    </div>
  );
}

function DocumentTableSkeletonCards({
  rows,
  visibleColumns,
}: {
  rows: number[];
  visibleColumns: DocumentColumn[];
}) {
  return (
    <div className="flex flex-col gap-3 p-4">
      {rows.map((row) => (
        <GridTableCard
          fields={visibleColumns.map((column) => ({
            key: column,
            label: ARTIFACT_COLUMN_LABELS[column],
            value: <Skeleton className="h-3 w-16" />,
          }))}
          header={<Skeleton className="h-3 w-2/3" />}
          key={row}
        />
      ))}
    </div>
  );
}

function noopSort() {}
