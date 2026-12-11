import "server-only";

import type { RankingResponse } from "@repo/api/src/types/analytics";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  errorResponse,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";
import { rankingQuerySchema } from "../analytics-validators";
import { rankingService } from "./service";

export const GET = withAnyAuth<RankingResponse, "/agent-components/ranking">(
  async ({ user }, request) => {
    const { params: query, errorResponse: parseError } = parseQueryParams(
      request,
      rankingQuerySchema
    );
    if (parseError) {
      return parseError;
    }
    const { kind, limit } = query;

    try {
      const response = await rankingService.getRanking({
        organizationId: user.organizationId,
        kind,
        limit,
      });
      return successResponse(response);
    } catch (error) {
      return errorResponse("Failed to fetch component ranking", error);
    }
  },
  { requiredScopes: ["read"] }
);
