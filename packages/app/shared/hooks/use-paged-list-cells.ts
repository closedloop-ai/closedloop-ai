"use client";

import type { ListGroupHeader } from "@repo/api/src/types/list-page-contract";
import { artifactRouteGrouping } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-route-state";
import {
  type TableCollapsedGroups,
  tableGroupingAxisKey,
} from "@repo/app/shared/lib/table-collapsed-groups";
import { buildSubgroupKey } from "@repo/design-system/lib/grid-table-v2-rows";
import type { RefetchOptions } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ARTIFACT_GROUP_NO_VALUE } from "../components/generic-artifact-surface/preview/components/artifact-list-grouping";
import type {
  PagedListCellDescriptor,
  PagedListCellState,
} from "../lib/paged-list-source";

export function usePagedListCells<Row>({
  identity,
  active,
  rowId,
  scrollContainer,
  refetchGroups,
}: {
  identity: string;
  active: readonly PagedListCellDescriptor[];
  rowId: (row: Row) => string;
  scrollContainer?: HTMLElement | null;
  refetchGroups?: (options: RefetchOptions) => unknown;
}) {
  const [held, setHeld] = useState<{
    identity: string;
    cells: Record<string, PagedListCellState<Row>>;
  }>({ identity: "", cells: Object.create(null) });
  const cells = held.identity === identity ? held.cells : emptyCells<Row>();
  const cellsRef = useRef(cells);
  cellsRef.current = cells;
  const [visible, setVisible] = useState<{
    identity: string;
    ids: ReadonlySet<string>;
  }>({ identity: "", ids: new Set() });
  const enabledCellIds =
    visible.identity === identity ? visible.ids : EMPTY_IDS;
  const onCellChange = useCallback(
    (id: string, state: PagedListCellState<Row>) => {
      setHeld((current) => ({
        identity,
        cells: {
          ...(current.identity === identity ? current.cells : {}),
          [id]: state,
        },
      }));
    },
    [identity]
  );
  const rows = useMemo(() => {
    const seen = new Set<string>();
    const ordered: Row[] = [];
    for (const cell of active) {
      for (const row of cells[cell.id]?.items ?? []) {
        const id = rowId(row);
        if (!seen.has(id)) {
          seen.add(id);
          ordered.push(row);
        }
      }
    }
    return ordered;
  }, [active, cells, rowId]);
  const firstPagePending = (cell: (typeof active)[number]) =>
    cells[cell.id] === undefined || cells[cell.id]?.isLoading === true;
  const isLoading =
    rows.length === 0 &&
    active.some(
      (cell) => enabledCellIds.has(cell.id) && firstPagePending(cell)
    );
  const isFirstPageLoading =
    active.length > 0 &&
    (enabledCellIds.size === 0 ||
      active.some(
        (cell) => enabledCellIds.has(cell.id) && firstPagePending(cell)
      ));
  const hasUnloadedCells = active.some(firstPagePending);
  const isFetching = active.some(
    (cell) => enabledCellIds.has(cell.id) && cells[cell.id]?.isFetching
  );
  const isFetchingNextPage = active.some(
    (cell) => enabledCellIds.has(cell.id) && cells[cell.id]?.isFetchingNextPage
  );
  const loadingCellIds = new Set(
    active
      .filter(
        (cell) =>
          enabledCellIds.has(cell.id) && cells[cell.id]?.isFetchingNextPage
      )
      .map(pagedListUiCellId)
  );
  const isError = active.some(
    (cell) => enabledCellIds.has(cell.id) && cells[cell.id]?.isError
  );
  const refetch = useCallback(
    (options?: RefetchOptions) => {
      for (const cell of active) {
        cells[cell.id]?.refetch(options);
      }
    },
    [active, cells]
  );
  const retryFailedReads = useCallback(() => {
    for (const { id } of active) {
      const read = cellsRef.current[id];
      if (read?.isError) {
        if (read.retryRead) {
          read.retryRead();
        } else {
          read.refetch({ cancelRefetch: false });
        }
      }
    }
  }, [active]);
  const uiCellIds = useMemo(() => pagedListUiCellIds(active), [active]);
  const loadCell = useCallback(
    (uiId: string) => {
      const id = uiCellIds.get(uiId);
      if (!id) {
        return;
      }
      const cell = cellsRef.current[id];
      if (cell) {
        cell.fetchNextPage();
        return;
      }
      setVisible((current) => {
        if (current.identity === identity && current.ids.has(id)) {
          return current;
        }
        return {
          identity,
          ids: new Set([
            ...(current.identity === identity ? current.ids : []),
            id,
          ]),
        };
      });
    },
    [identity, uiCellIds]
  );
  const nextRestoreCell = active.find((cell) => cellHasMore(cells[cell.id]));
  const loadNextForRestore = useCallback(() => {
    const nextVisible = renderedCellUiIds(scrollContainer).find((uiId) => {
      const id = uiCellIds.get(uiId);
      return id !== undefined && cellHasMore(cells[id]);
    });
    if (nextVisible) {
      loadCell(nextVisible);
      return;
    }
    if (nextRestoreCell) {
      loadCell(pagedListUiCellId(nextRestoreCell));
    }
  }, [cells, loadCell, nextRestoreCell, scrollContainer, uiCellIds]);
  const seen = useRef<{
    identity: string;
    cells: Record<string, PagedListCellState<Row>>;
  } | null>(null);
  useEffect(() => {
    const before = seen.current;
    seen.current = { identity, cells };
    if (
      !refetchGroups ||
      before?.identity !== identity ||
      before.cells === cells
    ) {
      return;
    }
    const moved = rereadMovedCellIds(active, before.cells, cells, rowId);
    if (moved.size === 0) {
      return;
    }
    for (const cell of active) {
      if (enabledCellIds.has(cell.id) && !moved.has(cell.id)) {
        cells[cell.id]?.refetch(JOIN_IN_FLIGHT);
      }
    }
    refetchGroups(JOIN_IN_FLIGHT);
  }, [active, cells, enabledCellIds, identity, refetchGroups, rowId]);
  return {
    rows,
    cells,
    enabledCellIds,
    onCellChange,
    isLoading,
    isFirstPageLoading,
    hasUnloadedCells,
    isFetching,
    isFetchingNextPage,
    loadingCellIds,
    isError,
    refetch,
    retryFailedReads,
    loadCell,
    restoreHasMore: nextRestoreCell !== undefined,
    restoreLoadedVersion: active.reduce(
      (count, cell) => count + (cells[cell.id]?.pageCount ?? 0),
      0
    ),
    loadNextForRestore,
  };
}

export function pagedListUiCellId(cell: PagedListCellDescriptor): string {
  return pagedListUiCellIdFromKeys(cell.groupKey, cell.secondaryGroupKey);
}

export function pagedListCellId(
  groupKey: string | null,
  subgroupKey: string | null
): string {
  return JSON.stringify([groupKey, subgroupKey]);
}

export function activePagedListCells({
  collapsedGroups,
  groupBy,
  groupOrder,
  groups,
  secondaryGroupBy,
  secondaryGroupOrder,
}: {
  collapsedGroups: TableCollapsedGroups;
  groupBy: string;
  groupOrder: "asc" | "custom" | "desc";
  groups: readonly ListGroupHeader[];
  secondaryGroupBy: string;
  secondaryGroupOrder: "asc" | "custom" | "desc";
}): PagedListCellDescriptor[] {
  const axis = tableGroupingAxisKey(
    artifactRouteGrouping(
      groupBy,
      secondaryGroupBy,
      groupOrder,
      secondaryGroupOrder
    )
  );
  const collapsed = new Set(axis === null ? [] : (collapsedGroups[axis] ?? []));
  const cells: PagedListCellDescriptor[] = [];
  for (const group of groups) {
    const groupKey = group.key ?? ARTIFACT_GROUP_NO_VALUE;
    if (!collapsed.has(groupKey)) {
      cells.push(...activeGroupCells(group, collapsed));
    }
  }
  return cells;
}

function activeGroupCells(
  group: ListGroupHeader,
  collapsed: ReadonlySet<string>
): PagedListCellDescriptor[] {
  const cells: PagedListCellDescriptor[] = [];
  const groupKey = group.key ?? ARTIFACT_GROUP_NO_VALUE;
  for (const subgroup of group.subgroups ?? [null]) {
    const subgroupKey = subgroup?.key ?? ARTIFACT_GROUP_NO_VALUE;
    if (subgroup && collapsed.has(buildSubgroupKey(groupKey, subgroupKey))) {
      continue;
    }
    const count = subgroup?.count ?? group.count;
    if (count === 0) {
      continue;
    }
    cells.push({
      id: pagedListCellId(group.key, subgroup?.key ?? null),
      groupKey: group.key,
      ...(subgroup === null ? {} : { secondaryGroupKey: subgroup.key }),
      count,
    });
  }
  return cells;
}

function pagedListUiCellIds(
  active: readonly PagedListCellDescriptor[]
): Map<string, string> {
  const ids = new Map<string, string>();
  for (const cell of active) {
    ids.set(pagedListUiCellId(cell), cell.id);
    if (cell.secondaryGroupKey === undefined) {
      const primary = cell.groupKey ?? ARTIFACT_GROUP_NO_VALUE;
      ids.set(JSON.stringify([primary, ""]), cell.id);
    }
  }
  return ids;
}

function renderedCellUiIds(scrollContainer: HTMLElement | null | undefined) {
  if (!scrollContainer) {
    return [];
  }
  return [
    ...scrollContainer.querySelectorAll<HTMLElement>(
      "[data-grid-cell-id],[data-artifact-board-lane]"
    ),
  ].flatMap((element) => {
    const id = element.dataset.gridCellId ?? element.dataset.artifactBoardLane;
    return id ? [id] : [];
  });
}

function cellHasMore<Row>(state: PagedListCellState<Row> | undefined) {
  return state === undefined || (!state.isError && state.hasNextPage);
}

function emptyCells<Row>(): Record<string, PagedListCellState<Row>> {
  return EMPTY_CELLS as Record<string, PagedListCellState<Row>>;
}

const EMPTY_CELLS: Record<string, PagedListCellState<unknown>> = Object.create(
  null
);
const EMPTY_IDS: ReadonlySet<string> = new Set();

export function pagedListUiCellIdFromKeys(
  groupKey: string | null,
  secondaryGroupKey?: string | null
): string {
  const primary = groupKey ?? ARTIFACT_GROUP_NO_VALUE;
  const secondary =
    secondaryGroupKey === undefined
      ? null
      : (secondaryGroupKey ?? ARTIFACT_GROUP_NO_VALUE);
  return JSON.stringify([primary, secondary]);
}

function rereadMovedCellIds<Row>(
  active: readonly PagedListCellDescriptor[],
  before: Record<string, PagedListCellState<Row>>,
  after: Record<string, PagedListCellState<Row>>,
  rowId: (row: Row) => string
): Set<string> {
  return new Set(
    active
      .filter((cell) =>
        rereadChangedMembership(before[cell.id], after[cell.id], rowId)
      )
      .map((cell) => cell.id)
  );
}

function rereadChangedMembership<Row>(
  before: PagedListCellState<Row> | undefined,
  after: PagedListCellState<Row> | undefined,
  rowId: (row: Row) => string
): boolean {
  if (
    !(before && after) ||
    before.pageCount === 0 ||
    after.pageCount === 0 ||
    after.pageCount > before.pageCount
  ) {
    return false;
  }
  const loaded = new Set(before.items.map(rowId));
  return (
    after.items.length !== loaded.size ||
    after.items.some((row) => !loaded.has(rowId(row)))
  );
}

const JOIN_IN_FLIGHT: RefetchOptions = { cancelRefetch: false };
