import "server-only";

import { OrganizationRole } from "@repo/api/src/types/organization-role";
import { TeamRole } from "@repo/api/src/types/teams";
import { withDb } from "@repo/database";
import type { ClerkOrganizationMembership } from "./clerk-service";

export async function listSeededRoster(params: {
  clerkOrgId: string;
  signedIn?: { clerkUserId: string; role: string };
}): Promise<ClerkOrganizationMembership[]> {
  const { homeTeam, users } = await withDb(async (db) => {
    const team = await db.team.findFirst({
      where: { organization: { clerkId: params.clerkOrgId } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true },
    });
    const rows = await db.user.findMany({
      where: { active: true, organization: { clerkId: params.clerkOrgId } },
      select: {
        id: true,
        clerkId: true,
        email: true,
        firstName: true,
        lastName: true,
        avatarUrl: true,
        createdAt: true,
        updatedAt: true,
        teamMemberships: {
          where: team ? { teamId: team.id } : { id: { in: [] } },
          select: { role: true },
        },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    return { homeTeam: team, users: rows };
  });
  return users.map((user) => ({
    id: `orgmem_${user.id}`,
    userId: user.clerkId,
    role:
      params.signedIn && user.clerkId === params.signedIn.clerkUserId
        ? params.signedIn.role
        : organizationRoleFor(
            homeTeam ? user.teamMemberships.at(0)?.role : undefined
          ),
    identifier: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    imageUrl: user.avatarUrl,
    createdAt: user.createdAt.getTime(),
    updatedAt: user.updatedAt.getTime(),
  }));
}

function organizationRoleFor(homeTeamRole: string | undefined): string {
  if (homeTeamRole === TeamRole.Owner) {
    return OrganizationRole.Owner;
  }
  if (homeTeamRole === TeamRole.Admin) {
    return OrganizationRole.Admin;
  }
  return OrganizationRole.Member;
}
