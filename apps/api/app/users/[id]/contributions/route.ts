import type { UserContributionHeatmap } from "@repo/api/src/types/user";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  errorResponse,
  notFoundResponse,
  successResponse,
} from "@/lib/route-utils";
import { usersService } from "../../service";
import { userProfileService } from "../../user-profile-service";

export const GET = withAnyAuth<
  UserContributionHeatmap,
  "/users/[id]/contributions"
>(async ({ user }, _request, params) => {
  try {
    const { id } = await params;

    const targetUser = await usersService.findById(id, user.organizationId);
    if (!targetUser) {
      return notFoundResponse("User");
    }

    const heatmap = await userProfileService.getUserContributionHeatmap(
      id,
      user.organizationId
    );
    return successResponse(heatmap);
  } catch (error) {
    return errorResponse("Failed to fetch user contribution heatmap", error);
  }
});
