import { z } from "zod";
import {
  badRequestResponse,
  errorResponse,
  notFoundResponse,
  successResponse,
} from "@/lib/route-utils";
import { withSessionMeshAuth } from "../../auth";
import { sessionMeshService } from "../../service";

const statusQuery = z.union([
  z.object({ messageId: z.string().uuid() }).strict(),
  z.object({ idempotencyKey: z.string().trim().min(1).max(500) }).strict(),
]);

export const GET = withSessionMeshAuth(async ({ user }, request) => {
  try {
    const query = statusQuery.safeParse(
      Object.fromEntries(request.nextUrl.searchParams)
    );
    if (!query.success) {
      return badRequestResponse(
        "Exactly one of messageId or idempotencyKey is required"
      );
    }
    const status = await sessionMeshService.authoredMessageStatus({
      organizationId: user.organizationId,
      userId: user.id,
      ...query.data,
    });
    if (!status) {
      return notFoundResponse("Session Mesh message");
    }
    return successResponse(status);
  } catch (error) {
    return errorResponse("Failed to read Session Mesh message status", error);
  }
});
