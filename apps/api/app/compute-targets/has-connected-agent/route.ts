import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { errorResponse, successResponse } from "@/lib/route-utils";
import { computeTargetsService } from "../service";

export const GET = withAnyAuth<
  { hasConnectedAgent: boolean },
  "/compute-targets/has-connected-agent"
>(async ({ user }) => {
  try {
    const hasConnectedAgent = await computeTargetsService.hasAnyForOrg(
      user.organizationId
    );
    return successResponse({ hasConnectedAgent });
  } catch (error) {
    return errorResponse("Failed to check connected agents", error);
  }
});
