import type { AgentComponentInvocationSessionTreePage } from "@repo/api/src/types/agent-component-invocation-session-tree";
import { withDb } from "@repo/database";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { isUuid } from "@/lib/is-uuid";
import {
  errorResponse,
  type IdRouteParams,
  notFoundResponse,
  parseQueryParams,
  successResponse,
} from "@/lib/route-utils";
import { loadAgentSessionInvocationTree } from "../../service/session-invocation-tree-read";
import { agentSessionInvocationTreeQuerySchema } from "../../validators";

export const GET = withAnyAuth<
  AgentComponentInvocationSessionTreePage,
  "/agent-sessions/[id]/invocation-tree"
>(
  async ({ user }, request, params) => {
    const { id } = (await params) as Awaited<IdRouteParams["params"]>;
    if (!isUuid(id)) {
      return notFoundResponse("Agent session");
    }
    const { params: query, errorResponse: queryError } = parseQueryParams(
      request,
      agentSessionInvocationTreeQuerySchema
    );
    if (queryError) {
      return queryError;
    }
    try {
      const page = await withDb((db) =>
        loadAgentSessionInvocationTree(db, {
          sessionId: id,
          organizationId: user.organizationId,
          ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
        })
      );
      if (!page) {
        return notFoundResponse("Agent session");
      }
      return successResponse(page);
    } catch (error) {
      return errorResponse("Failed to fetch session invocation tree", error);
    }
  },
  { requiredScopes: ["read"] }
);
