import type { ConfirmDifferentAccountResetResponse } from "@repo/api/src/types/github";
import { Status } from "@repo/api/src/types/result";
import { organizationsService } from "@/app/organizations/service";
import { withAuth } from "@/lib/auth/with-auth";
import { errorResponse, successResponse } from "@/lib/route-utils";
import { githubService } from "../../service";

export const POST = withAuth<
  ConfirmDifferentAccountResetResponse,
  "/integrations/github/connect/confirm-reset"
>(async ({ clerkOrgId, user }) => {
  const organization = await organizationsService.findByClerkId(clerkOrgId);

  if (!organization) {
    return errorResponse("Organization not found", null, 404);
  }

  const result = await githubService.confirmDifferentAccountReset({
    organizationId: organization.id,
    userId: user.id,
  });

  if (!result.ok) {
    const message =
      result.error === Status.Forbidden
        ? "GitHub installation is already connected to another organization"
        : "Cannot complete different-account reset";
    return errorResponse(message, null, result.error);
  }

  return successResponse({ confirmed: true });
});
