import type {
  BranchPageDetail,
  BranchPrCommentsResponse,
} from "@repo/api/src/types/branch";
import type { BranchSelectedPullRequestQuery } from "@repo/api/src/types/branch-associated-pull-request";
import type { BranchSelectedPullRequestDetailResponse } from "@repo/api/src/types/branch-selected-pull-request-detail";
import type { QueryClient, QueryKey } from "@tanstack/react-query";
import type { BranchesDataSource } from "../data-source/branches-data-source";

export function readCommentsFromLoadedDetail({
  queryClient,
  dataSource,
  detailKey,
  id,
  selection,
}: {
  queryClient: QueryClient;
  dataSource: Pick<BranchesDataSource, "commentsFromDetail">;
  detailKey: QueryKey;
  id: string;
  selection?: BranchSelectedPullRequestQuery;
}): BranchPrCommentsResponse | null {
  if (!dataSource.commentsFromDetail) {
    return null;
  }
  const state = queryClient.getQueryState<
    BranchPageDetail | BranchSelectedPullRequestDetailResponse
  >(detailKey);
  if (
    state?.status !== "success" ||
    state.fetchStatus !== "idle" ||
    state.isInvalidated ||
    !state.data ||
    !("sessions" in state.data)
  ) {
    return null;
  }
  return dataSource.commentsFromDetail(id, state.data, selection);
}
