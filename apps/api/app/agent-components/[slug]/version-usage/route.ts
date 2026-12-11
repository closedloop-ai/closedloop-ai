import "server-only";

import type { AgentComponentVersionUsageResponse } from "@repo/api/src/types/agent-component-version-usage";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  errorResponse,
  notFoundResponse,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";
import {
  type VersionUsageQueryParams,
  versionUsageQuerySchema,
} from "../../analytics-validators";
import { loadVersionUsageForOrg } from "../../service/detail-version-usage";

export const GET = withAnyAuth<
  AgentComponentVersionUsageResponse,
  "/agent-components/[slug]/version-usage"
>(
  async ({ user }, request, params) => {
    const { slug } = await params;
    const { params: query, errorResponse: parseError } = parseQueryParams(
      request,
      versionUsageQuerySchema
    );
    if (parseError) {
      return parseError;
    }
    const { version } = query as VersionUsageQueryParams;

    try {
      const result = await loadVersionUsageForOrg(
        user.organizationId,
        slug,
        version
      );
      if (!result) {
        return notFoundResponse("AgentComponent");
      }
      return successResponse(result);
    } catch (error) {
      return errorResponse("Failed to fetch component version usage", error);
    }
  },
  { requiredScopes: ["read"] }
);
