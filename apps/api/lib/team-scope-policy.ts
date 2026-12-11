import type { ApiResult } from "@repo/api/src/types/common";
import type { NextResponse } from "next/server";
import { teamsService } from "@/app/teams/service";
import { getOrgAdminStatus } from "@/lib/auth/org-admin";
import {
  OrgAdminDenialReason,
  roleUnresolvedResponse,
} from "@/lib/auth/org-admin-denial";
import { forbiddenResponse } from "@/lib/route-utils";

export const TeamScopeAuthorization = {
  Allowed: "allowed",
  Denied: "denied",
  Unresolved: "unresolved",
} as const;
export type TeamScopeAuthorization =
  (typeof TeamScopeAuthorization)[keyof typeof TeamScopeAuthorization];

export async function authorizeTeamScopeRead(input: {
  organizationId: string;
  userId: string;
  clerkOrgId: string;
  clerkUserId: string;
  teamId?: string;
  requiresTeamScope: boolean;
}): Promise<TeamScopeAuthorization> {
  if (!input.teamId) {
    return input.requiresTeamScope
      ? TeamScopeAuthorization.Denied
      : TeamScopeAuthorization.Allowed;
  }

  const teamExists = await teamsService.existsInOrganization(
    input.teamId,
    input.organizationId
  );
  if (!teamExists) {
    return TeamScopeAuthorization.Denied;
  }

  if (await teamsService.isMember(input.teamId, input.userId)) {
    return TeamScopeAuthorization.Allowed;
  }

  const adminStatus = await getOrgAdminStatus(
    input.clerkOrgId,
    input.clerkUserId
  );
  if (adminStatus.isAdmin) {
    return TeamScopeAuthorization.Allowed;
  }
  return adminStatus.reason === OrgAdminDenialReason.ProviderError
    ? TeamScopeAuthorization.Unresolved
    : TeamScopeAuthorization.Denied;
}

export function teamScopeRefusalResponse(
  authorization: TeamScopeAuthorization
): NextResponse<ApiResult<never>> | null {
  return TEAM_SCOPE_REFUSALS[authorization]();
}

const TEAM_SCOPE_REFUSALS: Record<
  TeamScopeAuthorization,
  () => NextResponse<ApiResult<never>> | null
> = {
  [TeamScopeAuthorization.Allowed]: () => null,
  [TeamScopeAuthorization.Denied]: () => forbiddenResponse(),
  [TeamScopeAuthorization.Unresolved]: () => roleUnresolvedResponse(),
};
