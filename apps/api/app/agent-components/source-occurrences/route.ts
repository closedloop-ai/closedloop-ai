import type { SourceOccurrenceListResponse } from "@repo/api/src/types/component-resolution";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  errorResponse,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";
import { agentComponentsService } from "../service";
import { sourceOccurrenceQuerySchema } from "../validators";

export const GET = withAnyAuth<
  SourceOccurrenceListResponse,
  "/agent-components/source-occurrences"
>(
  async ({ user }, request) => {
    const parsed = parseQueryParams(request, sourceOccurrenceQuerySchema);
    if (parsed.errorResponse) {
      return parsed.errorResponse;
    }
    const { definitionVersionId, offset, limit } = parsed.params;
    try {
      const response =
        await agentComponentsService.getSourceOccurrencePageForOrg(
          user.organizationId,
          definitionVersionId,
          offset,
          limit
        );
      return successResponse(response);
    } catch (error) {
      return errorResponse("Failed to fetch source occurrences", error);
    }
  },
  { requiredScopes: ["read"] }
);
