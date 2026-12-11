import { claireLookupValidator } from "@repo/api/src/types/claire";
import { errorResponse, parseBody, successResponse } from "@/lib/route-utils";
import { withSessionMeshAuth } from "../../auth";
import { claireService } from "../service";

export const POST = withSessionMeshAuth(async ({ user }, request) => {
  try {
    const { body, errorResponse: parseError } = await parseBody(
      request,
      claireLookupValidator
    );
    if (parseError) {
      return parseError;
    }
    return successResponse(
      await claireService.lookup({
        organizationId: user.organizationId,
        userId: user.id,
        query: body,
      })
    );
  } catch (error) {
    return errorResponse("Failed to look up Claire artifact", error);
  }
});
