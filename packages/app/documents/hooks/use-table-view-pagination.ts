"use client";

import type { ProjectTreeResponse } from "@repo/api/src/types/project-tree";
import { resolveTotalPages } from "@repo/api/src/utils/math";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import type { FilterCategory } from "@repo/app/documents/components/table/filter-category";
import {
  SORT_KEYS,
  SortKey,
} from "@repo/app/documents/components/table/sort-keys";
import { useTableViewOrdering } from "@repo/app/documents/hooks/use-table-view-ordering";
import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import type { GroupByMode } from "@repo/app/documents/lib/group-by";
import {
  buildTableViewPagePlan,
  countTableViewRows,
  pageTableView,
  type TableViewPage,
  type TableViewPagePlan,
  type TableViewPlanPage,
} from "@repo/app/documents/lib/table-view-pagination";
import { useFeatureFlagEnabled } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { useSortParams } from "@repo/app/shared/hooks/use-sort-params";
import { GROUPED_SECTION_PAGING_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { DEFAULT_TABLE_PAGE_SIZE } from "@repo/design-system/components/ui/table-page-size-select";
import { useEffect, useMemo, useRef, useState } from "react";

export type UseTableViewPaginationInput = {
  documents: DocumentRowData[];
  treeData: ProjectTreeResponse | null | undefined;
  filterCategory: FilterCategory;
  applyProjectFilters?: (items: DocumentRowItem[]) => DocumentRowItem[];
  isFilterActive: boolean;
  groupBy: GroupByMode;
  sortPersistenceKey: string | null;
  pageSize?: number;
  enabled?: boolean;
};

export type UseTableViewPaginationResult = {
  page: number;
  setPage: (page: number) => void;
  totalPages: number;
  total: number;
  from: number;
  to: number;
  pagedDocuments: DocumentRowData[];
  pagedTreeData: ProjectTreeResponse | null | undefined;
  sectionTotalsByKey?: ReadonlyMap<string, number>;
  continuedSectionKeys?: ReadonlySet<string>;
};

export function useTableViewPagination(
  input: UseTableViewPaginationInput
): UseTableViewPaginationResult {
  const pageSize = Math.max(1, input.pageSize ?? DEFAULT_TABLE_PAGE_SIZE);
  const [pageInput, setPage] = useState(0);

  const { sortBy, sortDir } = useSortParams<SortKey>({
    validColumns: SORT_KEYS,
    defaultColumn: SortKey.StackRank,
    defaultDirection: "asc",
    rememberedKey: input.sortPersistenceKey,
  });

  const applyProjectFilters = input.isFilterActive
    ? input.applyProjectFilters
    : undefined;

  const ordering = useTableViewOrdering();

  const countInput = useMemo(
    () => ({
      documents: input.documents,
      treeData: input.treeData,
      filterCategory: input.filterCategory,
      applyProjectFilters,
      sortBy,
      sortDir,
      groupBy: input.groupBy,
      ordering,
    }),
    [
      input.documents,
      input.treeData,
      input.filterCategory,
      applyProjectFilters,
      sortBy,
      sortDir,
      input.groupBy,
      ordering,
    ]
  );

  const isEnabled = input.enabled ?? true;
  const total = useMemo(
    () => (isEnabled ? countTableViewRows(countInput) : 0),
    [countInput, isEnabled]
  );

  const isSectionAwarePagingEnabled = useFeatureFlagEnabled(
    GROUPED_SECTION_PAGING_FEATURE_FLAG_KEY
  );
  const plan = useMemo(
    () =>
      isEnabled && isSectionAwarePagingEnabled
        ? buildTableViewPagePlan(countInput, pageSize)
        : null,
    [countInput, pageSize, isEnabled, isSectionAwarePagingEnabled]
  );

  const totalPages = resolvePagedTotalPages(plan, total, pageSize);

  const filterIdentity = useMemo(
    () => ({
      filterCategory: input.filterCategory,
      applyProjectFilters,
      sortBy,
      sortDir,
      groupBy: input.groupBy,
      ordering,
    }),
    [
      input.filterCategory,
      applyProjectFilters,
      sortBy,
      sortDir,
      input.groupBy,
      ordering,
    ]
  );
  const prevFilterIdentity = useRef(filterIdentity);
  if (prevFilterIdentity.current !== filterIdentity) {
    prevFilterIdentity.current = filterIdentity;
    if (pageInput !== 0) {
      setPage(0);
    }
  }

  const page = Math.max(0, Math.min(pageInput, totalPages - 1));
  useEffect(() => {
    if (pageInput !== page) {
      setPage(page);
    }
  }, [pageInput, page]);

  const planPage = plan?.pages[page];
  const planPageIds = plan ? (planPage?.ids ?? NO_PLAN_PAGE_IDS) : undefined;
  const { pagedDocuments, pagedTreeData }: TableViewPage = useMemo(
    () =>
      isEnabled
        ? pageTableView({ ...countInput, page, pageSize, pageIds: planPageIds })
        : {
            pagedDocuments: countInput.documents,
            pagedTreeData: countInput.treeData,
            total: 0,
          },
    [countInput, page, pageSize, isEnabled, planPageIds]
  );

  const pageOffset = plan
    ? countPlannedRowsBefore(plan, page)
    : page * pageSize;
  const from = total === 0 ? 0 : pageOffset + 1;
  const to = resolvePagedRangeEnd(plan, planPage, pageOffset, pageSize, total);

  return {
    page,
    setPage,
    totalPages,
    total,
    from,
    to,
    pagedDocuments,
    pagedTreeData,
    sectionTotalsByKey: plan?.sectionTotals,
    continuedSectionKeys: planPage?.continuedSectionKeys,
  };
}

function resolvePagedTotalPages(
  plan: TableViewPagePlan | null,
  total: number,
  pageSize: number
): number {
  if (plan === null) {
    return resolveTotalPages(total, pageSize);
  }
  return Math.max(1, plan.pages.length);
}

function countPlannedRowsBefore(plan: TableViewPagePlan, page: number): number {
  let offset = 0;
  for (let index = 0; index < page; index++) {
    offset += plan.pages[index]?.ids.length ?? 0;
  }
  return offset;
}

function resolvePagedRangeEnd(
  plan: TableViewPagePlan | null,
  planPage: TableViewPlanPage | undefined,
  pageOffset: number,
  pageSize: number,
  total: number
): number {
  if (plan === null) {
    return Math.min(pageOffset + pageSize, total);
  }
  return Math.min(pageOffset + (planPage?.ids.length ?? 0), total);
}

const NO_PLAN_PAGE_IDS: readonly string[] = [];
