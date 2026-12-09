import { sessionMeshImpactMaintenance } from "@/app/session-mesh/service/impact-maintenance";
import { validateCronSecret } from "@/lib/auth/cron-secret";
import { withRequestCompleted } from "@/lib/observability/with-request-completed";
import { errorResponse, successResponse } from "@/lib/route-utils";

export const maxDuration = 60;

export const GET = withRequestCompleted(async (request: Request) => {
  const deadline = Date.now() + 40_000;
  const denied = validateCronSecret(request, "[rollup-session-mesh]");
  if (denied) {
    return denied;
  }
  try {
    return successResponse(
      await sessionMeshImpactMaintenance.run(new Date(), deadline)
    );
  } catch (error) {
    return errorResponse("Failed to roll up Session Mesh impact", error);
  }
});
