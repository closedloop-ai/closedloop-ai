import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { penseroDeliveryWindow } from "@/lib/delivery-points/delivery-point-window";
import { parseQueryParams, successResponse } from "@/lib/route-utils";
import { teamScopeRefusalResponse } from "@/lib/team-scope-policy";
import { listQueryRefusalMetadata } from "../list-query-param";
import { authorizeAgentSessionTeamScope } from "../route-helpers";
import { agentSessionsService } from "../service";
import { sessionsPenseroPointsReader } from "../service/pensero-points-per-dollar";
import { penseroSessionPopulationIsWhole } from "../service/pensero-population-alignment";
import { agentSessionUsageQuerySchema } from "../validators";

export const GET = withAnyAuth<
  AgentSessionUsageSummary,
  "/agent-sessions/usage"
>(async ({ user, clerkOrgId, clerkUserId }, request) => {
  const { params, errorResponse } = parseQueryParams(
    request,
    agentSessionUsageQuerySchema,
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

  const readPenseroPointsPerDollar = penseroSessionPopulationIsWhole(params)
    ? await sessionsPenseroPointsReader(
        { userId: user.id, clerkUserId },
        user.organizationId,
        penseroDeliveryWindow(params)
      )
    : undefined;

  const summary = await agentSessionsService.getUsageSummary(
    {
      organizationId: user.organizationId,
      viewerId: user.id,
      filters: params,
    },
    readPenseroPointsPerDollar
  );

  return successResponse({
    ...summary,
    ...(params.componentSlug ? { componentScope: params.componentSlug } : {}),
  });
});
