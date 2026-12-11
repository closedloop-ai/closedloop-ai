import type {
  ListFacetCounts,
  ListGroupHeader,
} from "@repo/api/src/types/list-page-contract";
import type { RefetchOptions } from "@tanstack/react-query";
import type { ComponentType } from "react";

export type PagedListPage<Row> = {
  items: readonly Row[];
  total?: number;
  nextCursor?: string;
  hasMore: boolean;
  pageInfo?: { limit: number };
};

export type PagedListLoadRequest = { rows?: number };

export type PagedListWalk<Row> = {
  rows: Row[];
  total: number | null;
  hasData: boolean;
  hasMore: boolean;
  loadedVersion: number;
  isLoading: boolean;
  isFetching: boolean;
  isFetchingNextPage: boolean;
  isError: boolean;
  loadMore: (request?: PagedListLoadRequest) => void;
  refetch: (options?: RefetchOptions) => unknown;
};

export type PagedListSource<
  Row,
  GroupRequest = unknown,
> = PagedListWalk<Row> & {
  queryIdentity: readonly unknown[];
  restoreKey: string | null;
  loadingLabel: string;
  gridTemplateColumns?: string;
  columnIds?: readonly string[];
  loadingCellIds?: ReadonlySet<string>;
  groups?: readonly ListGroupHeader[];
  facets?: ListFacetCounts;
  groupRequest?: GroupRequest;
  batchColumns: readonly PagedBatchColumn[];
};

export type PagedListCellState<Row> = {
  items: Row[];
  pageCount: number;
  hasNextPage: boolean;
  isFetching: boolean;
  isFetchingNextPage: boolean;
  isLoading: boolean;
  isError: boolean;
  fetchNextPage: () => void;
  refetch: (options?: RefetchOptions) => void;
  /** Repeats the failed read when ordinary refetch would refresh retained pages. */
  retryRead?: () => void;
};

export type PagedListCellDescriptor = {
  id: string;
  groupKey: string | null;
  secondaryGroupKey?: string | null;
  count: number;
};

export type PagedListGroupReaderProps<Row, GroupRequest> = {
  cells: readonly PagedListCellDescriptor[];
  enabledCellIds: ReadonlySet<string>;
  onCellChange: (id: string, state: PagedListCellState<Row>) => void;
  request: GroupRequest;
};

export type PagedListGroupReader<Row, GroupRequest> = ComponentType<
  PagedListGroupReaderProps<Row, GroupRequest>
>;

export type PagedBatchColumn = {
  id: string;
  columnIds: readonly string[];
  enabled?: (context: PagedBatchColumnContext) => boolean;
};

type PagedBatchColumnContext = {
  layout: string;
  visibleColumnIds: ReadonlySet<string>;
  columnVisible: boolean;
};

export function uniqueRowsInServerOrder<Row>(
  pages: readonly { items: readonly Row[] }[],
  rowId: (row: Row) => string
): Row[] {
  const seen = new Set<string>();
  const rows: Row[] = [];
  for (const page of pages) {
    for (const row of page.items) {
      const id = rowId(row);
      if (!seen.has(id)) {
        seen.add(id);
        rows.push(row);
      }
    }
  }
  return rows;
}

export function pagedListNextCursor<Row>(
  page: PagedListPage<Row>
): string | null {
  return page.hasMore ? (page.nextCursor ?? null) : null;
}

export function pagedBatchColumnEnabled(
  column: PagedBatchColumn,
  layout: string,
  visibleColumnIds: ReadonlySet<string>
): boolean {
  const columnVisible = column.columnIds.some((id) => visibleColumnIds.has(id));
  return column.enabled
    ? column.enabled({ layout, visibleColumnIds, columnVisible })
    : columnVisible;
}
