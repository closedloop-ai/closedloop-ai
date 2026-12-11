import type { GetBranchesResponse } from "@repo/api/src/types/github";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  errorResponse,
  parseRepositoryRouteLimit,
  successResponse,
} from "@/lib/route-utils";
import { githubService } from "../../../service";

export const GET = withAnyAuth<
  GetBranchesResponse,
  "/integrations/github/repositories/[id]/branches"
>(async ({ user }, request, params) => {
  try {
    const { id } = await params;

    const url = new URL(request.url);
    const limitParam = url.searchParams.get("limit");
    const limit = parseRepositoryRouteLimit(limitParam, 20);

    if (Number.isNaN(limit) || limit <= 0) {
      return errorResponse(
        "Invalid limit parameter",
        new Error("limit must be a positive number"),
        400
      );
    }

    const response = await githubService.getBranches(
      id,
      user.organizationId,
      limit,
      user.id
    );

    return successResponse(response);
  } catch (error) {
    return errorResponse("Failed to fetch GitHub branches", error);
  }
});
