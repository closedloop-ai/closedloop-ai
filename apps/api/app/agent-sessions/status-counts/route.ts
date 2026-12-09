import type { AgentSessionStatusCountsResponse } from "@repo/api/src/types/agent-session-status-counts";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { parseQueryParams, successResponse } from "@/lib/route-utils";
import { teamScopeRefusalResponse } from "@/lib/team-scope-policy";
import { listQueryRefusalMetadata } from "../list-query-param";
import { authorizeAgentSessionTeamScope } from "../route-helpers";
import { buildAgentSessionStatusCounts } from "../service/status-counts";
import { agentSessionStatusCountsQuerySchema } from "../validators";

export const GET = withAnyAuth<
  AgentSessionStatusCountsResponse,
  "/agent-sessions/status-counts"
>(async ({ user, clerkOrgId, clerkUserId }, request) => {
  const { params, errorResponse } = parseQueryParams(
    request,
    agentSessionStatusCountsQuerySchema,
    {
      errorMetadata: listQueryRefusalMetadata,
    }
  );
  if (errorResponse) {
    return errorResponse;
  }

  const teamScopeAllowed = await authorizeAgentSessionTeamScope({
    organizationId: user.organizationId,
    userId: user.id,
    clerkOrgId,
    clerkUserId,
    filters: params,
  });
  const teamScopeRefusal = teamScopeRefusalResponse(teamScopeAllowed);
  if (teamScopeRefusal) {
    return teamScopeRefusal;
  }

  const counts = await buildAgentSessionStatusCounts({
    organizationId: user.organizationId,
    viewerId: user.id,
    filters: params,
  });

  return successResponse(counts);
});
