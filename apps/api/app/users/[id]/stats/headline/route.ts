import type { UserProfileHeadline } from "@repo/api/src/types/user";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  badRequestResponse,
  errorResponse,
  notFoundResponse,
  successResponse,
} from "@/lib/route-utils";
import { usersService } from "../../../service";
import { userProfileService } from "../../../user-profile-service";

export const GET = withAnyAuth<
  UserProfileHeadline,
  "/users/[id]/stats/headline"
>(async ({ user }, request, params) => {
  try {
    const { id } = await params;

    const startDateParam = request.nextUrl.searchParams.get("startDate");
    let startDate: Date | undefined;
    if (startDateParam) {
      startDate = new Date(startDateParam);
      if (Number.isNaN(startDate.getTime())) {
        return badRequestResponse("Invalid startDate format");
      }
    }

    const targetUser = await usersService.findById(id, user.organizationId);
    if (!targetUser) {
      return notFoundResponse("User");
    }

    const headline = await userProfileService.getUserProfileHeadline(
      id,
      user.organizationId,
      startDate
    );
    return successResponse(headline);
  } catch (error) {
    return errorResponse("Failed to fetch user profile headline", error);
  }
});
