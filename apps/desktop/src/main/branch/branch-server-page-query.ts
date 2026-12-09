import {
  type BranchListResponse,
  type BranchRow,
  BranchViewerScope,
} from "@repo/api/src/types/branch";
import {
  BranchListCohortScope,
  branchListCohortKey,
  completeBranchLastActiveCohort,
} from "@repo/api/src/types/branch-list-cohort";
import {
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BranchListPageMode,
  BranchListSortDirection,
  BranchListSortKey,
  type BranchServerPageQuery,
  normalizeBranchListSearch,
} from "@repo/api/src/types/branch-list-contract";
import { branchServerPageQuerySchema } from "@repo/api/src/types/branch-list-contract-schema";
import type { BranchStatusOrdering } from "@repo/api/src/types/branch-status-order";
import {
  buildBranchServerPageSnapshot,
  countRetainedUnavailableBranchRows,
} from "@repo/lib/branches/branch-list-page";
import type { SharedBranchesListRequest } from "../../shared/shared-branches-contract.js";

export function toDesktopBranchServerPageQuery(
  request: SharedBranchesListRequest
): BranchServerPageQuery {
  const normalizedSearch = normalizeBranchListSearch(request.search);
  return branchServerPageQuerySchema.parse({
    pageMode: BranchListPageMode.Server,
    limit: request.limit ?? BRANCH_LIST_SERVER_PAGE_SIZE,
    offset: request.offset ?? 0,
    ...(request.startDate ? { startDate: request.startDate } : {}),
    ...(request.endDate ? { endDate: request.endDate } : {}),
    ...(request.names ? { names: request.names } : {}),
    ...(request.owners ? { owners: request.owners } : {}),
    ...(request.statuses ? { statuses: request.statuses } : {}),
    ...(request.pullRequests ? { pullRequests: request.pullRequests } : {}),
    ...(request.lastActiveRanges
      ? { lastActiveRanges: request.lastActiveRanges }
      : {}),
    ...(request.repositories ? { repositories: request.repositories } : {}),
    ...(request.tags ? { tags: request.tags } : {}),
    ...(request.priorities ? { priorities: request.priorities } : {}),
    ...(request.locMin === undefined ? {} : { locMin: request.locMin }),
    ...(request.locMax === undefined ? {} : { locMax: request.locMax }),
    ...(normalizedSearch ? { search: normalizedSearch } : {}),
    sortKey: request.sortKey ?? BranchListSortKey.LastActivity,
    sortDir: request.sortDir ?? BranchListSortDirection.Desc,
  });
}

export function buildBranchServerPageEnvelope(
  projected: readonly BranchRow[],
  request: SharedBranchesListRequest,
  evaluationNow: Date,
  ordering?: BranchStatusOrdering
) {
  const nowIso = evaluationNow.toISOString();
  const { cohortRows, page } = buildBranchServerPageSnapshot(
    projected,
    toDesktopBranchServerPageQuery(request),
    nowIso,
    ordering
  );
  const response: BranchListResponse = {
    ...page,
    viewerScope: BranchViewerScope.Self,
    hasMore: page.pageInfo.offset + page.items.length < page.total,
    lastActiveCohort: completeBranchLastActiveCohort({
      scope: BranchListCohortScope.RequestFilters,
      cohortKey: branchListCohortKey(request),
      evaluationNow,
      total: page.total,
      retainedUnavailable: countRetainedUnavailableBranchRows(
        cohortRows,
        nowIso
      ),
    }),
  };
  return { cohortRows, page, response };
}

export function emptySharedBranchesServerPage(
  request: SharedBranchesListRequest
): BranchListResponse {
  return buildBranchServerPageEnvelope(
    [],
    { ...request, pageMode: BranchListPageMode.Server },
    new Date()
  ).response;
}
