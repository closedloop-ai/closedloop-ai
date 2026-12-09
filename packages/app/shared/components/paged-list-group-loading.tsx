"use client";

import { PagedListLoading } from "@repo/app/shared/components/paged-list-loading";
import { pagedListUiCellIdFromKeys } from "@repo/app/shared/hooks/use-paged-list-cells";
import type { PagedListSource } from "@repo/app/shared/lib/paged-list-source";
import type { GridColumnTracks } from "@repo/design-system/lib/grid-table-aria";
import type { ReactNode } from "react";

export type PagedListLoadingSource = Pick<
  PagedListSource<unknown>,
  "isFetchingNextPage" | "loadingCellIds" | "loadingLabel" | "rows"
>;

type PagedListLoadingTracks = {
  columnIds: readonly string[];
  columnTracks?: GridColumnTracks;
  gridTemplateColumns?: string;
};

type Keyed = { key: string };

export function pagedListGroupLoadingSlots<Group extends Keyed>(
  source: PagedListLoadingSource | undefined,
  tracks: PagedListLoadingTracks,
  renderAfterGroup?: (group: Group) => ReactNode
): {
  renderAfterGroup: (group: Group) => ReactNode;
  renderAfterSubgroup: (subgroup: Group, group: Group) => ReactNode;
} {
  const loading = (navigable: boolean) =>
    source ? (
      <PagedListLoading
        columnIds={tracks.columnIds}
        columnTracks={tracks.columnTracks}
        gridTemplateColumns={tracks.gridTemplateColumns}
        grouped
        label={source.loadingLabel}
        navigable={navigable}
      />
    ) : null;
  const isLoading = (groupKey: string, subgroupKey?: string) =>
    source?.loadingCellIds?.has(
      pagedListUiCellIdFromKeys(groupKey, subgroupKey)
    ) === true;
  return {
    renderAfterGroup: (group) => {
      const before = renderAfterGroup?.(group);
      if (!isLoading(group.key)) {
        return before;
      }
      return (
        <>
          {before}
          {loading(before === null || before === undefined)}
        </>
      );
    },
    renderAfterSubgroup: (subgroup, group) =>
      isLoading(group.key, subgroup.key) ? loading(true) : null,
  };
}

export function pagedListAppendsEndLoading<
  Source extends PagedListLoadingSource,
>(source: Source | undefined): source is Source {
  return (
    source !== undefined &&
    !pagedListLoadsUnderCells(source) &&
    source.isFetchingNextPage &&
    source.rows.length > 0
  );
}

export function pagedListLoadsUnderCells(
  source: Pick<PagedListLoadingSource, "loadingCellIds"> | undefined
): boolean {
  return source?.loadingCellIds !== undefined;
}
