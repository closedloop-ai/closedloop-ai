import type { ComputeTarget } from "@repo/api/src/types/compute-target";
import { waitUntil } from "@vercel/functions";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { errorResponse, successResponse } from "@/lib/route-utils";
import { computeTargetsService } from "./service";

export const GET = withAnyAuth<ComputeTarget[], "/compute-targets">(
  async ({ user }) => {
    try {
      waitUntil(
        computeTargetsService
          .markStaleTargetsOffline({
            organizationId: user.organizationId,
          })
          .catch(() => {})
      );

      const targets = await computeTargetsService.listAvailableForOrg(
        user.organizationId,
        user.id
      );

      return successResponse(targets);
    } catch (error) {
      return errorResponse("Failed to fetch compute targets", error);
    }
  }
);
