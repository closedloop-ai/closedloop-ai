import { SlugPrefix } from "@repo/api/src/types/slug-prefix";
import { generateSlug } from "@/lib/slug-generator";
import type { AgentSessionUpsertTx } from "./records";

export async function repairCreateArmRace(
  tx: AgentSessionUpsertTx,
  input: {
    organizationId: string;
    existingArtifactId: string | null;
    persistedArtifactId: string;
    freshPullRequestLinks: boolean;
  }
): Promise<{ shouldUpdatePullRequestLinks: boolean }> {
  const tookCreateArm =
    input.existingArtifactId !== null &&
    input.persistedArtifactId !== input.existingArtifactId;
  if (!tookCreateArm) {
    return { shouldUpdatePullRequestLinks: input.freshPullRequestLinks };
  }
  await tx.artifact.update({
    where: { id: input.persistedArtifactId },
    data: {
      slug: await generateSlug(input.organizationId, SlugPrefix.Session),
    },
    select: { id: true },
  });
  return { shouldUpdatePullRequestLinks: true };
}
