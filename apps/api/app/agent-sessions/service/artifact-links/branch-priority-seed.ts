import { ArtifactType } from "@repo/api/src/types/artifact";
import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import type { Priority } from "@repo/api/src/types/common";
import type { SyncedBranchArtifactRef } from "@repo/api/src/types/session-artifact-link";
import type { AgentSessionUpsertTx } from "../records";
import {
  type BranchRefAggregate,
  branchRefAggregateKey,
} from "./branch-ref-aggregate";

export type BranchPrioritySeed = { artifactId: string; priority: Priority };

export function branchRefPrioritiesByIdentity(
  refs: readonly SyncedBranchArtifactRef[]
): Map<string, Priority> {
  const priorities = new Map<string, Priority>();
  for (const ref of refs) {
    if (!ref.priority) {
      continue;
    }
    const key = branchRefAggregateKey({
      repositoryFullName: normalizeRepoFullName(ref.repositoryFullName),
      branchName: ref.branchName,
    });
    if (!priorities.has(key)) {
      priorities.set(key, ref.priority);
    }
  }
  return priorities;
}

export async function seedBranchPrioritiesIfUnset(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  seeds: readonly BranchPrioritySeed[]
): Promise<void> {
  const idsByPriority = new Map<Priority, string[]>();
  for (const seed of seeds) {
    const ids = idsByPriority.get(seed.priority) ?? [];
    ids.push(seed.artifactId);
    idsByPriority.set(seed.priority, ids);
  }
  for (const [priority, ids] of idsByPriority) {
    await tx.artifact.updateMany({
      where: {
        id: { in: ids },
        organizationId,
        type: ArtifactType.Branch,
        priority: null,
      },
      data: { priority },
    });
  }
}

export function withBranchPriorityClaim(
  aggregate: BranchRefAggregate,
  priority: Priority | undefined
): BranchRefAggregate {
  return priority ? { ...aggregate, priority } : aggregate;
}
