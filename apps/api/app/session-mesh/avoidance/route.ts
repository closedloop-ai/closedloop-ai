import { Status } from "@repo/api/src/types/result";
import { sessionMeshAvoidanceValidator } from "@repo/api/src/types/session-mesh-avoidance";
import {
  conflictResponse,
  errorResponse,
  forbiddenResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import { withSessionMeshAuth } from "../auth";
import { sessionMeshAvoidanceService } from "../service/avoidance";

export const POST = withSessionMeshAuth(
  async ({ user }, request) => {
    try {
      const { body, errorResponse: parseError } = await parseBody(
        request,
        sessionMeshAvoidanceValidator
      );
      if (parseError) {
        return parseError;
      }
      const result = await sessionMeshAvoidanceService.record(
        user.organizationId,
        user.id,
        body
      );
      if (!result.ok) {
        if (result.error === Status.Conflict) {
          return conflictResponse("Session Mesh outcome already recorded");
        }
        return forbiddenResponse();
      }
      return successResponse(result.value);
    } catch (error) {
      return errorResponse("Failed to record Session Mesh feedback", error);
    }
  },
  { requiredScopes: ["write"] }
);
