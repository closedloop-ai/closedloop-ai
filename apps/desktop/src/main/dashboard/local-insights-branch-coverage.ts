import {
  type DeliveryInsightsResponse,
  InsightsTileAvailabilityState,
  insightsPeriodDays,
} from "@closedloop-ai/loops-api/insights";
import { branchCoverageBuckets } from "@closedloop-ai/loops-api/insights-branch-coverage";
import { stableUtcListWindow } from "@closedloop-ai/loops-api/stable-utc-window";
import {
  BranchListFacetAvailability,
  BranchListPageMode,
  BranchListPullRequestPresence,
} from "@repo/api/src/types/branch-list-contract";
import type { InsightsPeriod } from "@repo/api/src/types/insights";
import { z } from "zod";
import { isDbHostShutdownError } from "../../shared/db-host-shutdown-error.js";
import { SHARED_BRANCHES_TRANSIENT_ERROR_CODE } from "../../shared/shared-branches-contract.js";
import {
  type BranchSyncSource,
  getSharedBranchesServerListData,
} from "../branch/shared-branches-api.js";
import type {
  BranchListSnapshot,
  BranchListSnapshotRequest,
} from "../database/branch-list-snapshot-read.js";
import { gatewayLog } from "../logging/gateway-logger.js";

export async function withLocalBranchCoverage(
  delivery: DeliveryInsightsResponse,
  source: BranchSyncSource,
  period: InsightsPeriod,
  readListSnapshot: (
    request: BranchListSnapshotRequest
  ) => Promise<BranchListSnapshot>,
  now: Date = new Date()
): Promise<DeliveryInsightsResponse> {
  let pullRequests: BranchPullRequestFacet;
  try {
    const list = await getSharedBranchesServerListData(
      source,
      {
        ...stableUtcListWindow(insightsPeriodDays(period), now),
        pageMode: BranchListPageMode.Server,
      },
      readListSnapshot
    );
    pullRequests = list.facets?.pullRequests;
  } catch (error) {
    if (isRedrivableBranchReadFailure(error)) {
      throw error;
    }
    gatewayLog.warn(
      LOG_TAG,
      `local Dashboard Branch coverage read failed: ${error instanceof Error ? error.message : String(error)}`
    );
    return delivery;
  }
  if (pullRequests?.availability !== BranchListFacetAvailability.Complete) {
    return delivery;
  }
  const count = (presence: BranchListPullRequestPresence) =>
    pullRequests.options.find((option) => option.id === presence)?.count ?? 0;
  const available = InsightsTileAvailabilityState.Available;
  return {
    ...delivery,
    tileAvailability: {
      ...delivery.tileAvailability,
      "chart:branchesWithoutPr": available,
      "chart:branchesWithoutPr:donut": available,
    },
    charts: {
      ...delivery.charts,
      branchesWithoutPr: branchCoverageBuckets(
        count(BranchListPullRequestPresence.Linked),
        count(BranchListPullRequestPresence.None)
      ),
    },
  };
}

type BranchPullRequestFacet =
  | NonNullable<
      Awaited<ReturnType<typeof getSharedBranchesServerListData>>["facets"]
    >["pullRequests"]
  | undefined;

function isRedrivableBranchReadFailure(error: unknown): boolean {
  return (
    isDbHostShutdownError(error) ||
    (error instanceof Error &&
      error.message === SHARED_BRANCHES_TRANSIENT_ERROR_CODE)
  );
}

const LOG_TAG = "dashboard-insights";

export function isDeliveryInsights(
  insights: unknown
): insights is DeliveryInsightsResponse {
  return DELIVERY_BRANCH_COVERAGE_SHAPE.safeParse(insights).success;
}

const DELIVERY_BRANCH_COVERAGE_SHAPE = z.object({
  charts: z.object({ branchesWithoutPr: z.array(z.unknown()) }),
});
