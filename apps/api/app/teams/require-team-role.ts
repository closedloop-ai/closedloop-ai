import type { ApiResult } from "@repo/api/src/types/common";
import type { TeamRole } from "@repo/api/src/types/teams";
import type { User } from "@repo/api/src/types/user";
import type { NextResponse } from "next/server";
import { forbiddenResponse, notFoundResponse } from "@/lib/route-utils";
import { teamsService } from "./service";

export async function requireTeamRole(
  teamId: string,
  user: Pick<User, "id" | "organizationId">,
  requiredRole: TeamRole
): Promise<NextResponse<ApiResult<never>> | null> {
  const exists = await teamsService.existsInOrganization(
    teamId,
    user.organizationId
  );
  if (!exists) {
    return notFoundResponse("Team");
  }

  const hasPermission = await teamsService.hasRole({
    teamId,
    organizationId: user.organizationId,
    userId: user.id,
    requiredRole,
  });
  if (hasPermission) {
    return null;
  }

  const stillExists = await teamsService.existsInOrganization(
    teamId,
    user.organizationId
  );
  if (stillExists) {
    return forbiddenResponse();
  }
  return notFoundResponse("Team");
}
