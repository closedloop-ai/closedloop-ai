import { clairePublishValidator } from "@repo/api/src/types/claire";
import {
  badRequestResponse,
  errorResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import { withSessionMeshAuth } from "../auth";
import { claireService } from "./service";

export const POST = withSessionMeshAuth(
  async ({ user }, request) => {
    try {
      const { body, errorResponse: parseError } = await parseBody(
        request,
        clairePublishValidator
      );
      if (parseError) {
        return parseError;
      }
      const result = await claireService.publish({
        organizationId: user.organizationId,
        userId: user.id,
        artifact: body,
      });
      if (!result.ok) {
        return badRequestResponse("Claire artifact rejected", {
          code: result.error,
        });
      }
      return successResponse(result.value);
    } catch (error) {
      return errorResponse("Failed to publish Claire artifact", error);
    }
  },
  { requiredScopes: ["write"] }
);
