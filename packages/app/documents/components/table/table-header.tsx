"use client";

import type { DocumentColumn } from "@repo/app/shared/hooks/use-column-visibility";
import {
  ARTIFACT_COLUMN_LABELS,
  NON_SORTABLE_COLUMNS,
} from "@repo/app/shared/hooks/use-column-visibility";
import type { SortDirection } from "@repo/app/shared/lib/table-utils";
import { ROW_ACTIONS_COLUMN } from "@repo/design-system/components/ui/grid-table";
import { TableGridHeaderV2 } from "@repo/design-system/components/ui/table-grid-header-v2";
import { ariaColumnHeaderProps } from "@repo/design-system/lib/grid-table-aria";
import { cn } from "@repo/design-system/lib/utils";
import {
  getDocumentRowGridTemplateColumns,
  getDocumentTableColumnCount,
} from "./document-row";

type NameSortOption = { readonly key: string; readonly label: string };

type DocumentTableHeaderProps = {
  className?: string;
  visibleColumns: DocumentColumn[];
  sortBy: string | null;
  sortDir: SortDirection;
  onSort: (column: string, direction: SortDirection) => void;
  showSelectAll?: boolean;
  allSelected?: boolean;
  someSelected?: boolean;
  onSelectAll?: (checked: boolean) => void;
  nameSortOptions?: readonly NameSortOption[];
  onClearSort?: () => void;
  onReorderColumns?: (nextVisibleOrder: string[]) => void;
  insideAriaTable?: boolean;
};

export function DocumentTableHeader({
  className,
  visibleColumns,
  sortBy,
  sortDir,
  onSort,
  showSelectAll,
  allSelected,
  someSelected,
  onSelectAll,
  nameSortOptions,
  onClearSort,
  onReorderColumns,
  insideAriaTable = false,
}: DocumentTableHeaderProps) {
  const gridTemplateColumns = getDocumentRowGridTemplateColumns(
    visibleColumns.length
  );

  return (
    <TableGridHeaderV2
      allSelected={allSelected}
      className={cn("[.min-w-fit_&]:min-w-max", className)}
      columns={visibleColumns.map((column) => ({
        id: column,
        label: ARTIFACT_COLUMN_LABELS[column],
        sortable: !NON_SORTABLE_COLUMNS.has(column),
      }))}
      gridTemplateColumns={gridTemplateColumns}
      insideAriaTable={insideAriaTable}
      leadingSortKey={nameSortOptions ? undefined : "title"}
      leadingSortOptions={nameSortOptions}
      onClearSort={onClearSort}
      onSelectAll={onSelectAll}
      onSort={onSort}
      reorder={
        onReorderColumns
          ? { columnOrder: visibleColumns, onReorder: onReorderColumns }
          : undefined
      }
      showSelectAll={showSelectAll}
      someSelected={someSelected}
      sortBy={sortBy}
      sortDir={sortDir}
      trailingCell={
        <div
          {...ariaColumnHeaderProps(
            insideAriaTable,
            getDocumentTableColumnCount(visibleColumns.length),
            ROW_ACTIONS_COLUMN.ariaLabel
          )}
          className="h-full border-l"
        />
      }
    />
  );
}
