import {
  type BranchListResponse,
  type BranchRow,
  BranchViewerScope,
} from "@repo/api/src/types/branch";
import {
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BRANCH_LIST_SERVER_PAGE_SIZE_OPTIONS,
  BranchListCapability,
  BranchListFacetAvailability,
} from "@repo/api/src/types/branch-list-contract";

export function makeBranchServerPage(
  items: BranchRow[] = [],
  viewerScope: BranchViewerScope = BranchViewerScope.Organization
): BranchListResponse {
  const emptyFacet = {
    availability: BranchListFacetAvailability.Complete,
    options: [],
  };
  return {
    items,
    total: items.length,
    viewerScope,
    hasMore: false,
    pageInfo: {
      capability: BranchListCapability.ServerPaginationV1,
      limit:
        BRANCH_LIST_SERVER_PAGE_SIZE_OPTIONS.find(
          (size) => size >= items.length
        ) ??
        BRANCH_LIST_SERVER_PAGE_SIZE_OPTIONS.at(-1) ??
        BRANCH_LIST_SERVER_PAGE_SIZE,
      offset: 0,
      requestedOffset: 0,
      now: "2026-08-18T18:00:00.000Z",
    },
    facets: {
      names: emptyFacet,
      owners: emptyFacet,
      collaborators: emptyFacet,
      statuses: emptyFacet,
      pullRequests: emptyFacet,
      lastActiveRanges: emptyFacet,
      repositories: emptyFacet,
      tags: emptyFacet,
    },
  };
}
