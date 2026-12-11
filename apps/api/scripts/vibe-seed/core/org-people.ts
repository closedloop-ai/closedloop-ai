import { TeamRole } from "@repo/api/src/types/teams";
import { withDb } from "@repo/database";
import { teamsService } from "@/app/teams/service";
import { usersService } from "@/app/users/service";
import { gitHubPerson } from "../github/store-work";
import type { VibeSeedContext } from "../stage";
import { resolveHomeTeamId } from "./org-setup";
import { vibeSeedAvatar } from "./person-avatars";
import { reserveSeedUser } from "./seed-ids";
import {
  VIBE_GOLDEN_USERS,
  VIBE_SEED_OWNER,
  VIBE_SEED_SIGNED_IN_PERSON,
  VIBE_SEED_TEAMMATES,
  type VibeSeedPerson,
} from "./seed-people";

export async function seedOrgPeople(context: VibeSeedContext): Promise<void> {
  const { organizationId } = context;
  await applyProfile(
    context.userId,
    organizationId,
    VIBE_SEED_SIGNED_IN_PERSON
  );
  await connectGitHub(
    context.userId,
    organizationId,
    VIBE_SEED_SIGNED_IN_PERSON
  );
  const teamId = await resolveHomeTeamId(context);
  const owner = await upsertPerson(organizationId, VIBE_SEED_OWNER);
  await ensureTeamRole(teamId, owner, TeamRole.Owner);
  await ensureTeamRole(teamId, context.userId, TeamRole.Admin);
  let added = 0;
  for (const person of VIBE_SEED_TEAMMATES) {
    const userId = await upsertPerson(organizationId, person);
    if (!(await teamsService.getMember(teamId, userId))) {
      await teamsService.addMember({
        teamId,
        userId,
        role: TeamRole.Member,
      });
      added += 1;
    }
  }
  context.log(
    `org people: owner and ${VIBE_SEED_TEAMMATES.length} teammate(s), ${added} added to team ${teamId}`
  );
}

async function applyProfile(
  userId: string,
  organizationId: string,
  person: VibeSeedPerson
): Promise<void> {
  await usersService.update(userId, organizationId, {
    role: person.role,
    githubUsername: person.githubUsername,
  });
}

export async function relabelGoldenUsers(
  context: VibeSeedContext
): Promise<void> {
  for (const person of VIBE_GOLDEN_USERS) {
    await context.prisma.user.updateMany({
      where: {
        organizationId: context.organizationId,
        OR: [{ firstName: person.sourceFirstName }, { email: person.email }],
      },
      data: {
        firstName: person.firstName,
        lastName: person.lastName,
        email: person.email,
        avatarUrl: vibeSeedAvatar(person.avatarHandle),
      },
    });
  }
}

export async function upsertPerson(
  organizationId: string,
  person: VibeSeedPerson
): Promise<string> {
  await reserveSeedUser({
    clerkId: person.clerkId,
    organizationId,
    email: person.email,
  });
  const user = await usersService.upsertByClerkIdAndOrg({
    clerkId: person.clerkId,
    organizationId,
    email: person.email,
    firstName: person.firstName,
    lastName: person.lastName,
    avatarUrl: vibeSeedAvatar(person.githubUsername),
    phoneNumber: null,
    role: person.role,
  });
  await applyProfile(user.id, organizationId, person);
  await connectGitHub(user.id, organizationId, person);
  return user.id;
}

async function ensureTeamRole(
  teamId: string,
  userId: string,
  role: TeamRole
): Promise<void> {
  const member = await teamsService.getMember(teamId, userId);
  if (!member) {
    await teamsService.addMember({ teamId, userId, role });
    return;
  }
  if (member.role !== role) {
    await teamsService.updateMemberRole({ teamId, userId, role });
  }
}

async function connectGitHub(
  userId: string,
  organizationId: string,
  person: VibeSeedPerson
): Promise<void> {
  const login = person.githubUsername;
  const identity = {
    githubUserId: String(gitHubPerson(login).id),
    githubNodeId: null,
    login,
    normalizedLogin: login.toLowerCase(),
    avatarUrl: vibeSeedAvatar(login),
    profileUrl: `https://github.com/${login}`,
    revokedAt: null,
  };
  await withDb((db) =>
    db.gitHubUserConnection.upsert({
      where: { organizationId_userId: { organizationId, userId } },
      create: { organizationId, userId, ...identity },
      update: identity,
      select: { id: true },
    })
  );
}
