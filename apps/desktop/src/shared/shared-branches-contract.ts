import {
  type BranchAnalytics,
  type BranchKpi,
  BranchKpiState,
  type BranchListResponse,
  type BranchQueryFilters,
  BranchViewerScope,
  NO_BRANCH_KPI_BASELINE,
} from "@repo/api/src/types/branch";
import type { BranchSelectedPullRequestQuery } from "@repo/api/src/types/branch-associated-pull-request";
import type {
  BranchTraceResult,
  MergedTraceItem,
} from "@repo/api/src/types/branch-trace";
import type { BranchUsageSummary } from "@repo/api/src/types/branch-usage";
import type { ListQueryExpression } from "@repo/api/src/types/list-query-expression";

export const SHARED_BRANCHES_IPC_CHANNELS = {
  list: "desktop:shared-branches:list",
  detail: "desktop:shared-branches:detail",
  trace: "desktop:shared-branches:trace",
  usage: "desktop:shared-branches:usage",
  analytics: "desktop:shared-branches:analytics",
} as const;

export type SharedBranchesIpcChannel =
  (typeof SHARED_BRANCHES_IPC_CHANNELS)[keyof typeof SHARED_BRANCHES_IPC_CHANNELS];

export const SHARED_BRANCHES_IPC_CHANNEL_LIST: readonly SharedBranchesIpcChannel[] =
  Object.values(SHARED_BRANCHES_IPC_CHANNELS);

export type SharedBranchesQuery = BranchQueryFilters;

export const LOCAL_BRANCH_READ = { skipCloudHydration: true } as const;
export type SharedBranchesLocalReadHint = {
  skipCloudHydration?: boolean;
};
export type SharedBranchesLocalReadRequest = SharedBranchesQuery &
  SharedBranchesLocalReadHint & {
    listQuery?: ListQueryExpression;
  };
export type SharedBranchesListRequest = SharedBranchesLocalReadRequest & {
  ids?: readonly string[];
  forceRefresh?: boolean;
};

export type SharedBranchesDetailRequest = BranchSelectedPullRequestQuery & {
  id: string;
  forceRefresh?: boolean;
} & SharedBranchesLocalReadHint;

export type SharedBranchTraceResponse = BranchTraceResult | MergedTraceItem[];

export const SHARED_BRANCHES_NOT_FOUND_CODE = "LOCAL_BRANCH_NOT_FOUND" as const;
export const SHARED_BRANCHES_SOURCE_ERROR_CODE =
  "LOCAL_BRANCHES_SOURCE_ERROR" as const;
export const SHARED_BRANCHES_TRANSIENT_ERROR_CODE =
  "LOCAL_BRANCHES_SOURCE_TRANSIENT" as const;

function unavailableKpi(): BranchKpi {
  return {
    value: null,
    state: BranchKpiState.Unavailable,
    ...NO_BRANCH_KPI_BASELINE,
  };
}

export function emptySharedBranchesListResponse(): BranchListResponse {
  return {
    items: [],
    total: 0,
    viewerScope: BranchViewerScope.Self,
  };
}

export function emptySharedBranchesUsageSummary(): BranchUsageSummary {
  return {
    viewerScope: BranchViewerScope.Self,
    totalBranches: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCacheReadTokens: 0,
    totalCacheWriteTokens: 0,
    totalEstimatedCost: 0,
    subscriptionEstimatedCost: 0,
    apiEstimatedCost: 0,
    hourBuckets: [],
    phaseStacks: [],
    byActor: [],
  };
}

export function emptySharedBranchesAnalytics(): BranchAnalytics {
  return {
    viewerScope: BranchViewerScope.Self,
    medianPrSize: unavailableKpi(),
    mergeRate: unavailableKpi(),
    medianTimeToMergeMs: unavailableKpi(),
    activePrCount: unavailableKpi(),
    mergedCount: unavailableKpi(),
    leadTimeForChangeMs: unavailableKpi(),
    locPerDollar: unavailableKpi(),
    totalSpendUsd: unavailableKpi(),
    activeBranchCount: unavailableKpi(),
    buildVsReworkSplit: {
      buildPct: null,
      reworkPct: null,
      state: BranchKpiState.Unavailable,
    },
  };
}
