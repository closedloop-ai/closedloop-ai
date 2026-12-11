import type { ATTRIBUTION_CONTRACT_VERSION } from "./attribution-evidence.ts";
import type { BranchPageDetail } from "./branch.ts";
import type { BranchTracePageResult } from "./branch-trace-paging.ts";

export type SessionTimelineDetail = Pick<
  BranchPageDetail,
  "id" | "sessions" | "mergedTrace" | "estimatedCostUsd" | "attributedCostUsd"
> &
  Partial<
    Pick<
      BranchPageDetail,
      | "additions"
      | "deletions"
      | "commits"
      | "mergedAt"
      | "openedAt"
      | "prNumber"
      | "associatedPullRequests"
    >
  >;

export type DocumentSessionsResponse = {
  detail: SessionTimelineDetail;
  trace: BranchTracePageResult;
  attributionContractVersion?: typeof ATTRIBUTION_CONTRACT_VERSION;
  contributingSessionIds?: string[];
};
