import type { BranchAnalytics } from "@repo/api/src/types/branch";
import { branchAnalyticsQuerySchema } from "@/app/branches/branch-list-query";
import { cohortPenseroReaderForRequest } from "@/app/branches/branch-pensero-window";
import { branchReadService } from "@/app/branches/branch-read-service";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { listQueryRefusalMetadata } from "@/lib/list-query-param";
import {
  RequestPhase,
  recordRequestAuthPhase,
  timeRequestPhase,
} from "@/lib/observability/request-span-attribution";
import {
  errorResponse,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";

export const GET = withAnyAuth<BranchAnalytics, "/branches/analytics">(
  async ({ clerkUserId, user }, request) => {
    recordRequestAuthPhase();
    const { params, errorResponse: parseErrorResponse } = parseQueryParams(
      request,
      branchAnalyticsQuerySchema,
      { errorMetadata: listQueryRefusalMetadata }
    );
    if (parseErrorResponse) {
      return parseErrorResponse;
    }
    try {
      const response = await branchReadService.getBranchAnalytics(
        user.organizationId,
        params,
        cohortPenseroReaderForRequest(
          { userId: user.id, clerkUserId },
          user.organizationId,
          params
        )
      );
      return await timeRequestPhase(RequestPhase.Serialization, () =>
        Promise.resolve(successResponse(response))
      );
    } catch (error) {
      return errorResponse("Failed to fetch branch analytics", error);
    }
  },
  { requiredScopes: ["read"] }
);
