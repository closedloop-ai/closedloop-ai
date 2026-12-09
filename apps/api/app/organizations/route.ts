import type { Organization } from "@repo/api/src/types/organization";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { errorResponse, successResponse } from "@/lib/route-utils";
import { organizationsService } from "./service";

export const GET = withAnyAuth<Organization[], "/organizations">(
  async ({ user }) => {
    try {
      const organization = await organizationsService.findDetailById(
        user.organizationId
      );

      return successResponse(organization ? [organization] : []);
    } catch (error) {
      return errorResponse("Failed to fetch organizations", error);
    }
  }
);
