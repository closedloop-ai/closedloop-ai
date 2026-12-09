"use client";

import {
  DEFAULT_TABLE_PAGE_SIZE,
  TABLE_PAGE_SIZE_OPTIONS_EXTENDED,
} from "@repo/design-system/components/ui/table-page-size-select";
import { usePath } from "@repo/navigation/use-path";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTablePageSizeOptions } from "../../shared/hooks/use-table-page-size-options";
import { initialFacetParamsSource } from "../../shared/lib/facet-filter-params";
import type { RememberedValues } from "../../shared/remembered-view/remembered-view-field";
import type { RememberedUniverses } from "../../shared/remembered-view/remembered-view-policy";
import { useMemoryRememberedStore } from "../../shared/remembered-view/remembered-view-stores";
import { useRememberedView } from "../../shared/remembered-view/use-remembered-view";
import { useRememberedViewListWriter } from "../../shared/remembered-view/use-remembered-view-list-writer";
import {
  parseBranchPageParam,
  withoutUnsupportedBranchTagFilter,
  writeBranchPageParam,
} from "../lib/branch-filter-params";
import type { BranchFilters } from "../lib/branch-row";
import type { BranchAppliedArrangement } from "../lib/branch-saved-views";
import {
  BRANCHES_REMEMBERED_VIEW,
  type BranchesRememberedFields,
  type BranchRememberedViewSource,
} from "../lib/branches-remembered-view";

export function useUrlSyncedBranchServerState(
  persistence?: {
    remembered?: BranchRememberedViewSource;
    isArrangementSettled?: boolean;
    universes?: RememberedUniverses<BranchesRememberedFields>;
  },
  tagsSupported = true
) {
  const searchParams = useSearchParamsValue();
  const routePath = usePath();
  const [initialPage] = useState(() =>
    parseBranchPageParam(initialFacetParamsSource(searchParams, routePath))
  );
  const memoryStore = useMemoryRememberedStore<BranchesRememberedFields>();
  const remembered = persistence?.remembered;
  const view = useRememberedView(BRANCHES_REMEMBERED_VIEW, {
    store: remembered?.store ?? memoryStore,
    universes: persistence?.universes,
  });
  const rememberedFilters = view.value.filters;
  const filters = useMemo(
    () => withoutUnsupportedBranchTagFilter(rememberedFilters, tagsSupported),
    [rememberedFilters, tagsSupported]
  );
  const [page, setPageState] = useState(initialPage);
  const isRestored = view.isReady;
  const isArrangementSettled = persistence?.isArrangementSettled ?? true;
  const storedPageSize = normalizeBranchPageSize(
    view.value.pageSize,
    DEFAULT_TABLE_PAGE_SIZE
  );
  const { isReady: isPageSizeReady, pageSize: offeredPageSize } =
    useTablePageSizeOptions(storedPageSize);
  const pageSize = normalizeBranchPageSize(offeredPageSize, storedPageSize);
  const { apply, setPageSize: rememberPageSize } = view;
  const linkResolved = useCallback(
    (value: RememberedValues<BranchesRememberedFields>) => ({
      filters: withoutUnsupportedBranchTagFilter(value.filters, tagsSupported),
      pageSize: value.pageSize === storedPageSize ? pageSize : value.pageSize,
    }),
    [pageSize, storedPageSize, tagsSupported]
  );
  const writeCurrentPage = useCallback(
    (params: URLSearchParams) => writeBranchPageParam(params, page),
    [page]
  );
  const writeList = useRememberedViewListWriter(view, {
    extra: writeCurrentPage,
    mirrorUrl: pageSize === storedPageSize,
    overrides: linkResolved,
  });
  const setPage = useCallback(
    (nextPage: number) => {
      const normalized = Math.max(0, Math.floor(nextPage));
      setPageState(normalized);
      writeList((params) => writeBranchPageParam(params, normalized));
    },
    [writeList]
  );
  const handleFiltersChange = useCallback(
    (nextFilters: BranchFilters, appliedPageSize?: number) => {
      const filters = withoutUnsupportedBranchTagFilter(
        nextFilters,
        tagsSupported
      );
      const changed = apply(
        appliedPageSize === undefined
          ? { filters }
          : {
              filters,
              pageSize: normalizeBranchPageSize(
                appliedPageSize,
                storedPageSize
              ),
            }
      );
      if (changed) {
        setPage(0);
      }
    },
    [apply, setPage, storedPageSize, tagsSupported]
  );
  const setPageSize = useCallback(
    (nextPageSize: number) => {
      if (
        rememberPageSize(normalizeBranchPageSize(nextPageSize, storedPageSize))
      ) {
        setPage(0);
      }
    },
    [rememberPageSize, setPage, storedPageSize]
  );
  const replaceViewParams = useCallback(() => writeList(), [writeList]);
  const recordApplyArrangement = remembered?.applyArrangement;
  const applyArrangement = useCallback(
    (arrangement: BranchAppliedArrangement) => {
      apply({
        collapsedGroups: arrangement.collapsedGroups,
        grouping: arrangement.grouping,
      });
      recordApplyArrangement?.(arrangement);
    },
    [apply, recordApplyArrangement]
  );
  return {
    applyArrangement,
    collapsedGroups: view.value.collapsedGroups,
    commitCollapsedGroups: view.setCollapsedGroups,
    commitGrouping: view.setGrouping,
    grouping: view.value.grouping,
    replaceViewParams,
    resetView: view.reset,
    filters,
    handleFiltersChange,
    isPageSizeReady,
    isReadReady: isRestored && isPageSizeReady && isArrangementSettled,
    page,
    pageSize,
    setPage,
    setPageSize,
  };
}

type BranchGridTableV2PageSize =
  (typeof TABLE_PAGE_SIZE_OPTIONS_EXTENDED)[number];

function normalizeBranchPageSize(
  nextPageSize: number,
  currentPageSize: BranchGridTableV2PageSize
): BranchGridTableV2PageSize {
  return TABLE_PAGE_SIZE_OPTIONS_EXTENDED.includes(
    nextPageSize as BranchGridTableV2PageSize
  )
    ? (nextPageSize as BranchGridTableV2PageSize)
    : currentPageSize;
}

export function useBranchServedStatusOrderingReset(
  servedStatusOrdering: string | null | undefined,
  setPage: (page: number) => void
): void {
  const previousServedStatusOrdering = useRef<string | null>(null);
  useEffect(() => {
    if (!servedStatusOrdering) {
      return;
    }
    const previous = previousServedStatusOrdering.current;
    previousServedStatusOrdering.current = servedStatusOrdering;
    if (previous !== null && previous !== servedStatusOrdering) {
      setPage(0);
    }
  }, [servedStatusOrdering, setPage]);
}
