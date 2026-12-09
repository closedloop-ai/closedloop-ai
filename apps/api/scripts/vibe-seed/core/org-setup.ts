import { TeamRole } from "@repo/database";
import { onboardingService } from "@/app/onboarding/service";
import { projectsService } from "@/app/projects/service";
import type { VibeSeedContext } from "../stage";

export async function linkProjectsToOwnedTeam(
  context: VibeSeedContext
): Promise<void> {
  const teamId = await resolveHomeTeamId(context);
  const projects = await context.prisma.project.findMany({
    where: { organizationId: context.organizationId, teams: { none: {} } },
    orderBy: { id: "asc" },
    select: { id: true },
  });
  for (const project of projects) {
    const result = await projectsService.update(
      project.id,
      context.organizationId,
      { teamIds: [teamId] }
    );
    if (!result.ok) {
      throw new Error(
        `linking project ${project.id} to team ${teamId} failed: ${JSON.stringify(result.error)}`
      );
    }
  }
  context.log(`linked ${projects.length} project(s) to team ${teamId}`);
}

export async function completeOnboardingWizard(
  context: VibeSeedContext
): Promise<void> {
  const status = await onboardingService.completeWizard(
    context.organizationId,
    context.userId
  );
  if (!status.wizardCompleted) {
    throw new Error("onboarding still reports the wizard as not completed");
  }
}

export async function resolveHomeTeamId(
  context: VibeSeedContext
): Promise<string> {
  const owned = await context.prisma.team.findFirst({
    where: {
      organizationId: context.organizationId,
      members: {
        some: {
          userId: context.userId,
          role: { in: [TeamRole.OWNER, TeamRole.ADMIN] },
        },
      },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  const team =
    owned ??
    (await context.prisma.team.findFirst({
      where: { organizationId: context.organizationId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true },
    }));
  if (!team) {
    throw new Error(
      `organization ${context.organizationId} has no team to link projects to; the base seed should have created one`
    );
  }
  return team.id;
}
