import { BranchBaseBranchSource } from "@repo/api/src/types/artifact";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  type SyncedPullRequestArtifactRef,
} from "@repo/api/src/types/session-artifact-link";
import {
  parseBranchBaseBranchSource,
  resolveBaseProvenance,
} from "@/app/branches/branch-state-transitions";
import type { AgentSessionUpsertTx } from "../records";

export function createdPullRequestBaseRef(
  ref: SyncedPullRequestArtifactRef
): string | undefined {
  if (
    ref.relation !== ArtifactRefRelation.Created ||
    ref.method !== ArtifactRefMethod.PrCreateOutput
  ) {
    return undefined;
  }
  return ref.baseRef;
}

export async function applyDesktopPullRequestBaseBranch(
  tx: AgentSessionUpsertTx,
  input: {
    organizationId: string;
    branchArtifactId: string;
    pullRequestDetailId: string;
    baseRef: string;
  }
): Promise<void> {
  const { organizationId, branchArtifactId, pullRequestDetailId, baseRef } =
    input;
  const existing = await tx.branchDetail.findFirst({
    where: { artifactId: branchArtifactId, organizationId },
    select: {
      baseBranch: true,
      baseBranchSource: true,
      currentPullRequestDetailId: true,
    },
  });
  if (existing?.currentPullRequestDetailId !== pullRequestDetailId) {
    return;
  }
  const resolved = resolveBaseProvenance(
    {
      baseBranch: baseRef,
      baseBranchSource: BranchBaseBranchSource.DesktopPullRequestBase,
    },
    {
      baseBranch: existing.baseBranch,
      baseBranchSource: parseBranchBaseBranchSource(existing.baseBranchSource),
    }
  );
  if (
    resolved.baseBranchSource !== BranchBaseBranchSource.DesktopPullRequestBase
  ) {
    return;
  }
  if (
    existing.baseBranch === resolved.baseBranch &&
    existing.baseBranchSource === resolved.baseBranchSource
  ) {
    return;
  }
  await tx.branchDetail.updateMany({
    where: {
      artifactId: branchArtifactId,
      organizationId,
      currentPullRequestDetailId: pullRequestDetailId,
      baseBranch: existing.baseBranch,
      baseBranchSource: existing.baseBranchSource,
    },
    data: {
      baseBranch: resolved.baseBranch,
      baseBranchSource: resolved.baseBranchSource,
    },
  });
}

export async function fillMissingPullRequestBaseRef(
  tx: AgentSessionUpsertTx,
  input: {
    organizationId: string;
    pullRequestDetailId: string;
    baseRef: string;
  }
): Promise<boolean> {
  const filled = await tx.pullRequestDetail.updateMany({
    where: {
      id: input.pullRequestDetailId,
      organizationId: input.organizationId,
      baseRefName: null,
    },
    data: { baseRefName: input.baseRef },
  });
  return filled.count === 1;
}
