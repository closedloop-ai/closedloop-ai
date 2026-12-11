"use client";

import type { ListGroupHeader } from "@repo/api/src/types/list-page-contract";
import type { PagedListGroupReader } from "@repo/app/shared/lib/paged-list-source";
import type { TableCollapsedGroups } from "@repo/app/shared/lib/table-collapsed-groups";
import type { RefetchOptions } from "@tanstack/react-query";
import { useMemo } from "react";
import {
  activePagedListCells,
  usePagedListCells,
} from "./use-paged-list-cells";

export function usePagedListGroupCollection<Row, GroupRequest>({
  controls,
  groups,
  reader: Reader,
  request,
  rowId,
  scrollContainer,
  refetchGroups,
}: {
  controls: {
    collapsedGroups: TableCollapsedGroups;
    groupBy: string;
    groupOrder: "asc" | "custom" | "desc";
    secondaryGroupBy: string;
    secondaryGroupOrder: "asc" | "custom" | "desc";
  };
  groups: readonly ListGroupHeader[] | undefined;
  reader: PagedListGroupReader<Row, GroupRequest> | undefined;
  request: GroupRequest | undefined;
  rowId: (row: Row) => string;
  scrollContainer?: HTMLElement | null;
  refetchGroups?: (options: RefetchOptions) => unknown;
}) {
  const identity = useMemo(
    () => (request === undefined ? "" : JSON.stringify(request)),
    [request]
  );
  const active = useMemo(
    () =>
      groups && request !== undefined && Reader
        ? activePagedListCells({ ...controls, groups })
        : [],
    [controls, groups, Reader, request]
  );
  const { rows, enabledCellIds, onCellChange, ...collection } =
    usePagedListCells<Row>({
      identity,
      active,
      rowId,
      scrollContainer,
      refetchGroups,
    });
  const hasGroupedReader = request !== undefined && Reader !== undefined;
  return {
    ...collection,
    rows,
    active,
    groupedContinuation: hasGroupedReader
      ? {
          hasMore: collection.restoreHasMore,
          isFetching: collection.isFetchingNextPage,
          isReady: groups !== undefined,
          loadedVersion: collection.restoreLoadedVersion,
          loadMore: collection.loadNextForRestore,
          onCellNearEnd: collection.loadCell,
        }
      : undefined,
    sources:
      groups && request !== undefined && Reader ? (
        <Reader
          cells={active}
          enabledCellIds={enabledCellIds}
          key={identity}
          onCellChange={onCellChange}
          request={request}
        />
      ) : null,
  };
}
