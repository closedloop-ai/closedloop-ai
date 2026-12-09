import type { BranchPushSource } from "@repo/api/src/types/artifact";
import type { TransactionClient } from "@repo/database";

export async function stampBranchFirstPush(
  tx: TransactionClient,
  branchArtifactId: string,
  pushedAt: Date | null | undefined,
  pushSource: BranchPushSource
): Promise<void> {
  if (!pushedAt || Number.isNaN(pushedAt.getTime())) {
    return;
  }
  await tx.branchDetail.updateMany({
    where: {
      artifactId: branchArtifactId,
      OR: [{ firstPushedAt: null }, { firstPushedAt: { gt: pushedAt } }],
    },
    data: { firstPushedAt: pushedAt, pushSource },
  });
}
