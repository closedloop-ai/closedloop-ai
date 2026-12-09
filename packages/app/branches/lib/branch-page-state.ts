import { resolveTotalPages } from "@repo/api/src/utils/math";
import type { TableCollapsedGroups } from "@repo/app/shared/lib/table-collapsed-groups";
import type { TableGroupingState } from "@repo/design-system/components/ui/table-toolbar-model";
import type { BranchFilters, BranchRow } from "./branch-row";

type BranchControlState = {
  filters: BranchFilters;
  page: number;
  setPage: (page: number) => void;
  handleFiltersChange: (
    filters: BranchFilters,
    appliedPageSize?: number
  ) => void;
  replaceViewParams: () => void;
};

type BranchListPopulation = {
  readonly hasMore?: boolean;
  readonly items: readonly unknown[];
  readonly pageInfo?: {
    readonly limit: number;
    readonly offset: number;
  };
  readonly total: number;
};

export type ResolvedBranchPageState = BranchControlState &
  BranchGroupViewHandlers & {
    filteredRows: BranchRow[];
    pagedRows: BranchRow[];
    total: number;
    totalPages: number;
    pageSize: number;
    from: number;
    to: number;
  };

export function branchListHasCompletePopulation(
  data: BranchListPopulation | undefined
): boolean {
  return (
    data !== undefined &&
    data.hasMore !== true &&
    data.items.length === data.total
  );
}

export function resolveBranchPageState(input: {
  server: BranchControlState & BranchGroupViewCommits;
  data: BranchListPopulation | undefined;
  rows: BranchRow[];
  pageSize: number;
}): ResolvedBranchPageState {
  const total = input.data?.total ?? 0;
  const pageSize = input.data?.pageInfo?.limit ?? input.pageSize;
  const page = input.data?.pageInfo
    ? input.data.pageInfo.offset / pageSize
    : input.server.page;
  return {
    ...input.server,
    ...groupViewHandlers(input.server),
    page,
    filteredRows: input.rows,
    pagedRows: input.rows,
    total,
    totalPages: resolveTotalPages(total, pageSize),
    pageSize,
    from: total === 0 ? 0 : page * pageSize + 1,
    to: Math.min((page + 1) * pageSize, total),
  };
}

export function shouldWithholdBranchPageData(
  input: BranchPageDataPresentationInput
): boolean {
  if (!input.isViewReady) {
    return true;
  }
  return input.isPlaceholderData;
}

export function isBranchPageDataPresentationPending(
  input: BranchPageDataPresentationInput & {
    isPending: boolean;
    isError: boolean;
  }
): boolean {
  return (
    input.isPending || (shouldWithholdBranchPageData(input) && !input.isError)
  );
}

export function selectPresentedBranchPageData<T>(
  pageData: T | undefined,
  input: Omit<BranchPageDataPresentationInput, "pageData">
): T | undefined {
  if (shouldWithholdBranchPageData({ ...input, pageData })) {
    return undefined;
  }
  return pageData;
}

export type BranchPageDataPresentationInput = {
  isPlaceholderData: boolean;
  isViewReady: boolean;
  pageData?: unknown;
};

function groupViewHandlers(
  controls: BranchGroupViewCommits &
    Pick<BranchControlState, "replaceViewParams">
): BranchGroupViewHandlers {
  return {
    handleCollapsedGroupsChange: (collapsedGroups) => {
      controls.commitCollapsedGroups(collapsedGroups);
      controls.replaceViewParams();
    },
    handleGroupingChange: (grouping) => {
      controls.commitGrouping(grouping);
      controls.replaceViewParams();
    },
  };
}

type BranchGroupViewCommits = {
  commitCollapsedGroups: (collapsedGroups: TableCollapsedGroups) => void;
  commitGrouping: (grouping: TableGroupingState) => void;
};

type BranchGroupViewHandlers = {
  handleCollapsedGroupsChange: (collapsedGroups: TableCollapsedGroups) => void;
  handleGroupingChange: (grouping: TableGroupingState) => void;
};
