import type { VibeSeedContext } from "../stage";
import type { SeededBranch } from "./seeded-branches";

export async function assignBranchOwner(
  context: VibeSeedContext,
  branch: SeededBranch,
  login: string
): Promise<void> {
  const owner = await context.prisma.user.findFirst({
    where: { organizationId: context.organizationId, githubUsername: login },
    select: { id: true },
  });
  if (owner === null) {
    return;
  }
  await context.prisma.artifact.updateMany({
    where: {
      id: branch.artifactId,
      organizationId: context.organizationId,
      createdById: null,
    },
    data: { createdById: owner.id },
  });
  await context.prisma.artifact.updateMany({
    where: {
      id: branch.artifactId,
      organizationId: context.organizationId,
      assigneeId: null,
    },
    data: { assigneeId: owner.id },
  });
}
