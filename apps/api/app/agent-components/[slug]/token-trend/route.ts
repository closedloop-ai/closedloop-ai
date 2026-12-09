import "server-only";

import type { TokenTrendResponse } from "@repo/api/src/types/agent-component-analytics";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  errorResponse,
  notFoundResponse,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";
import { analyticsService } from "../../analytics-service";
import {
  type TokenTrendQueryParams,
  tokenTrendQuerySchema,
} from "../../analytics-validators";

export const GET = withAnyAuth<
  TokenTrendResponse,
  "/agent-components/[slug]/token-trend"
>(
  async ({ user }, request, params) => {
    const { slug } = await params;

    const { params: query, errorResponse: parseError } = parseQueryParams(
      request,
      tokenTrendQuerySchema
    );
    if (parseError) {
      return parseError;
    }
    const { userId, since, until, cursor } = query as TokenTrendQueryParams;

    try {
      const result = await analyticsService.fetchTokenTrend(
        user.organizationId,
        slug,
        { userId, since, until, cursor }
      );

      if (result === null) {
        return notFoundResponse("AgentComponent");
      }

      return successResponse(result);
    } catch (error) {
      return errorResponse("Failed to fetch token trend", error);
    }
  },
  { requiredScopes: ["read"] }
);
