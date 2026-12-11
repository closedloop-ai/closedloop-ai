import { sessionMeshAvoidanceUsage } from "@/app/session-mesh/service/avoidance-usage";
import { validateCronSecret } from "@/lib/auth/cron-secret";
import { withRequestCompleted } from "@/lib/observability/with-request-completed";
import { errorResponse, successResponse } from "@/lib/route-utils";

export const maxDuration = 300;

export const GET = withRequestCompleted(async (request: Request) => {
  const denied = validateCronSecret(request, "[reconcile-session-mesh-usage]");
  if (denied) {
    return denied;
  }
  const deadline = Date.now() + 240_000;
  try {
    return successResponse(await sessionMeshAvoidanceUsage.drain(deadline));
  } catch (error) {
    return errorResponse(
      "Failed to reconcile Session Mesh avoidance usage",
      error
    );
  }
});
