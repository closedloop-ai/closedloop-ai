import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import {
  authorizeTeamScopeRead,
  type TeamScopeAuthorization,
} from "@/lib/team-scope-policy";
import type { AgentSessionUsageQuery } from "./validators";

export function authorizeAgentSessionTeamScope(input: {
  organizationId: string;
  userId: string;
  clerkOrgId: string;
  clerkUserId: string;
  filters: AgentSessionUsageQuery;
}): Promise<TeamScopeAuthorization> {
  return authorizeTeamScopeRead({
    organizationId: input.organizationId,
    userId: input.userId,
    clerkOrgId: input.clerkOrgId,
    clerkUserId: input.clerkUserId,
    teamId: input.filters.teamId ?? undefined,
    requiresTeamScope:
      input.filters.viewerScope === AgentSessionViewerScope.Team,
  });
}
