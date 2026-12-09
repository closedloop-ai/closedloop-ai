import type { UserProfileStanding } from "@repo/api/src/types/user";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  errorResponse,
  notFoundResponse,
  successResponse,
} from "@/lib/route-utils";
import { usersService } from "../../service";
import { userProfileService } from "../../user-profile-service";

export const GET = withAnyAuth<UserProfileStanding, "/users/[id]/standing">(
  async ({ user }, _request, params) => {
    try {
      const { id } = await params;

      const targetUser = await usersService.findById(id, user.organizationId);
      if (!targetUser) {
        return notFoundResponse("User");
      }

      const standing = await userProfileService.getUserProfileStanding(
        id,
        user.organizationId
      );
      return successResponse(standing);
    } catch (error) {
      return errorResponse("Failed to fetch user profile standing", error);
    }
  }
);
