"use client";

import { useCallback, useMemo } from "react";
import {
  type PagedBatchColumn,
  pagedBatchColumnEnabled,
} from "../lib/paged-list-source";

export function usePagedBatchColumns<Row>({
  rows,
  rowId,
  columns,
  layout,
  visibleColumnIds,
}: {
  rows: readonly Row[];
  rowId: (row: Row) => string;
  columns: readonly PagedBatchColumn[];
  layout: string;
  visibleColumnIds: ReadonlySet<string>;
}): {
  rowIds: readonly string[];
  enabled: (columnId: string) => boolean;
} {
  const idKey = JSON.stringify(rows.map(rowId));
  const rowIds = useMemo<string[]>(() => JSON.parse(idKey), [idKey]);
  const wanted = useMemo(
    () =>
      new Set(
        columns
          .filter((column) =>
            pagedBatchColumnEnabled(column, layout, visibleColumnIds)
          )
          .map((column) => column.id)
      ),
    [columns, layout, visibleColumnIds]
  );
  const enabled = useCallback(
    (columnId: string) => wanted.has(columnId),
    [wanted]
  );
  return { rowIds, enabled };
}
