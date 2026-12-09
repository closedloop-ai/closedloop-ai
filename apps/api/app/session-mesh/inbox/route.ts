import { z } from "zod";
import {
  badRequestResponse,
  errorResponse,
  successResponse,
} from "@/lib/route-utils";
import { withSessionMeshAuth } from "../auth";
import { sessionMeshService } from "../service";
import { isMeshInboxCursor } from "../service/inbox";
export const GET = withSessionMeshAuth(async ({ user }, request) => {
  try {
    const agentId = request.nextUrl.searchParams.get("agentId")?.trim();
    if (!agentId) {
      return badRequestResponse("agentId is required");
    }
    const cursor = z
      .string()
      .refine(isMeshInboxCursor)
      .optional()
      .safeParse(request.nextUrl.searchParams.get("cursor") ?? undefined);
    if (!cursor.success) {
      return badRequestResponse("Invalid coordination cursor");
    }
    return successResponse(
      await sessionMeshService.inboxPage({
        organizationId: user.organizationId,
        userId: user.id,
        agentId,
        cursor: cursor.data,
      })
    );
  } catch (error) {
    return errorResponse("Failed to read Session Mesh inbox", error);
  }
});
