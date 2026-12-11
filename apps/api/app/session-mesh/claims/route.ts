import {
  badRequestResponse,
  errorResponse,
  successResponse,
} from "@/lib/route-utils";
import { withSessionMeshAuth } from "../auth";
import { sessionMeshService } from "../service";
import { parseClaimsCursor } from "../service/claims";

export const GET = withSessionMeshAuth(async ({ user }, request) => {
  try {
    const agentId = request.nextUrl.searchParams.get("agentId")?.trim();
    if (!agentId) {
      return badRequestResponse("agentId is required");
    }
    const rawCursor = request.nextUrl.searchParams.get("cursor");
    const cursor = rawCursor ? parseClaimsCursor(rawCursor) : undefined;
    if (cursor === null) {
      return badRequestResponse("Invalid claims cursor");
    }
    return successResponse(
      await sessionMeshService.authoredClaims({
        organizationId: user.organizationId,
        userId: user.id,
        agentId,
        ...(cursor ? { cursor } : {}),
      })
    );
  } catch (error) {
    return errorResponse("Failed to read Session Mesh claims", error);
  }
});
