import type { DesktopFeatureFlagAssignment } from "@repo/api/src/types/desktop-feature-flags";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { errorResponse, successResponse } from "@/lib/route-utils";
import { desktopFeatureFlagsService } from "./service";

export const GET = withAnyAuth<DesktopFeatureFlagAssignment>(
  async ({ user, clerkUserId }) => {
    try {
      return successResponse(
        await desktopFeatureFlagsService.get({
          userId: user.id,
          clerkUserId,
          organizationId: user.organizationId,
        })
      );
    } catch (error) {
      return errorResponse("Failed to resolve desktop feature flags", error);
    }
  }
);
