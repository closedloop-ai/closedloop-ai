import type { AgentComponentPageDataResult } from "@repo/api/src/utils/agent-component-page-data";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  errorResponse,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";
import { agentComponentPageDataService } from "./service";
import {
  type AgentComponentPageDataQueryParams,
  agentComponentPageDataQuerySchema,
} from "./validators";

export const GET = withAnyAuth<
  AgentComponentPageDataResult,
  "/agent-components/page-data"
>(
  async ({ user }, request) => {
    const { params, errorResponse: parseErrorResponse } = parseQueryParams(
      request,
      agentComponentPageDataQuerySchema
    );
    if (parseErrorResponse) {
      return parseErrorResponse;
    }
    try {
      const response = await agentComponentPageDataService.getPageDataForOrg(
        user.organizationId,
        params as AgentComponentPageDataQueryParams
      );
      return successResponse(response);
    } catch (error) {
      return errorResponse("Failed to fetch agent component page data", error);
    }
  },
  { requiredScopes: ["read"] }
);
