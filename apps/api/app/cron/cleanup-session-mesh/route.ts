import { claireRetentionService } from "@/app/session-mesh/claire/retention-service";
import { sessionMeshRetentionService } from "@/app/session-mesh/retention-service";
import { validateCronSecret } from "@/lib/auth/cron-secret";
import { errorResponse, successResponse } from "@/lib/route-utils";

export const maxDuration = 300;

export async function GET(request: Request): Promise<Response> {
  const denied = validateCronSecret(request, "[cleanup-session-mesh]");
  if (denied) {
    return denied;
  }
  const [mesh, claire] = await Promise.allSettled([
    sessionMeshRetentionService.sweep(),
    claireRetentionService.sweep(),
  ]);
  if (mesh.status === "rejected") {
    return errorResponse("Session Mesh retention cleanup failed", mesh.reason);
  }
  if (claire.status === "rejected") {
    return errorResponse("Claire retention cleanup failed", claire.reason);
  }
  return successResponse({ ...mesh.value, claire: claire.value });
}
