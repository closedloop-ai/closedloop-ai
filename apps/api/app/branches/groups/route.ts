import type { BranchListGroupsResponse } from "@repo/api/src/types/branch-list-contract";
import {
  type BranchListGroupsQuery,
  branchListGroupsQuerySchema,
} from "@/app/branches/branch-list-groups-query";
import { branchListGroupsService } from "@/app/branches/branch-list-groups-service";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { listQueryRefusalMetadata } from "@/lib/list-query-param";
import {
  errorResponse,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";

export const GET = withAnyAuth<BranchListGroupsResponse, "/branches/groups">(
  async ({ user }, request) => {
    const { params, errorResponse: parseErrorResponse } = parseQueryParams(
      request,
      branchListGroupsQuerySchema,
      { errorMetadata: listQueryRefusalMetadata }
    );
    if (parseErrorResponse) {
      return parseErrorResponse;
    }
    const { grouping, list } = params as BranchListGroupsQuery;
    try {
      return successResponse(
        await branchListGroupsService.listGroups(
          user.organizationId,
          list,
          grouping
        )
      );
    } catch (error) {
      return errorResponse("Failed to fetch branch groups", error);
    }
  },
  { requiredScopes: ["read"] }
);
