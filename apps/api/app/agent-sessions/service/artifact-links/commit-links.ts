import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import { CommitProvenanceSource } from "@repo/api/src/types/commit";
import type {
  SyncedArtifactRef,
  SyncedCommitArtifactRef,
} from "@repo/api/src/types/session-artifact-link";
import { ArtifactRefTargetKind } from "@repo/api/src/types/session-artifact-link";
import {
  type ReconcileCommitInput,
  reconcileCommitsOnTx,
} from "@/app/commits/commit-service";
import type { AgentSessionUpsertTx } from "../records";
import { storeUnresolvedRefs } from "./unresolved-refs";

type UnresolvedCommitRef = {
  repositoryFullName: string;
  branchName: string;
  sha: string;
};

function collectCommitRefs(
  artifactRefs: SyncedArtifactRef[] | undefined
): SyncedCommitArtifactRef[] {
  if (!artifactRefs) {
    return [];
  }
  return artifactRefs.filter(
    (ref): ref is SyncedCommitArtifactRef =>
      ref.kind === ArtifactRefTargetKind.Commit
  );
}

function storeUnresolvedCommitRefs(
  tx: AgentSessionUpsertTx,
  sessionArtifactId: string,
  unresolvedCommitRefs: UnresolvedCommitRef[]
): Promise<void> {
  return storeUnresolvedRefs<UnresolvedCommitRef>(
    tx,
    sessionArtifactId,
    "_unresolvedCommitRefs",
    (value): value is UnresolvedCommitRef =>
      value != null &&
      typeof value === "object" &&
      typeof (value as Record<string, unknown>).repositoryFullName ===
        "string" &&
      typeof (value as Record<string, unknown>).branchName === "string" &&
      typeof (value as Record<string, unknown>).sha === "string",
    (ref) => `${ref.repositoryFullName}#${ref.branchName}#${ref.sha}`,
    unresolvedCommitRefs
  );
}

export async function persistSessionCommitRefs(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  sessionArtifactId: string,
  artifactRefs: SyncedArtifactRef[] | undefined
): Promise<void> {
  if (artifactRefs === undefined) {
    return;
  }
  const commitRefs = collectCommitRefs(artifactRefs);
  if (commitRefs.length === 0) {
    return;
  }

  const branchArtifactIdByKey = await resolveBranchArtifactIds(
    tx,
    organizationId,
    commitRefs
  );

  const unresolved: UnresolvedCommitRef[] = [];
  const resolved: ReconcileCommitInput[] = [];
  for (const ref of commitRefs) {
    const repositoryFullName = normalizeRepoFullName(ref.repositoryFullName);
    const branchArtifactId = branchArtifactIdByKey.get(
      branchResolutionKey(repositoryFullName, ref.branchName)
    );
    if (branchArtifactId === undefined) {
      unresolved.push({
        repositoryFullName: ref.repositoryFullName,
        branchName: ref.branchName,
        sha: ref.sha,
      });
      continue;
    }
    resolved.push({
      organizationId,
      repositoryFullName,
      sha: ref.sha,
      branchArtifactId,
      source: CommitProvenanceSource.DesktopSync,
      message: ref.message ?? null,
      committedAt: ref.committedAt ? new Date(ref.committedAt) : null,
      linesAdded: ref.linesAdded ?? null,
      linesRemoved: ref.linesRemoved ?? null,
      filesChanged: ref.filesChanged ?? null,
    });
  }
  await reconcileCommitsOnTx(tx, resolved);

  if (unresolved.length > 0) {
    await storeUnresolvedCommitRefs(tx, sessionArtifactId, unresolved);
  }
}

function branchResolutionKey(
  repositoryFullName: string,
  branchName: string
): string {
  return JSON.stringify([repositoryFullName, branchName]);
}

async function resolveBranchArtifactIds(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  commitRefs: SyncedCommitArtifactRef[]
): Promise<Map<string, string>> {
  const pairByKey = new Map<
    string,
    { repositoryFullName: string; branchName: string }
  >();
  for (const ref of commitRefs) {
    const repositoryFullName = normalizeRepoFullName(ref.repositoryFullName);
    pairByKey.set(branchResolutionKey(repositoryFullName, ref.branchName), {
      repositoryFullName,
      branchName: ref.branchName,
    });
  }

  const branches = await tx.branchDetail.findMany({
    where: { organizationId, OR: [...pairByKey.values()] },
    select: {
      artifactId: true,
      repositoryFullName: true,
      branchName: true,
    },
  });

  const idByKey = new Map<string, string>();
  for (const branch of branches) {
    idByKey.set(
      branchResolutionKey(branch.repositoryFullName, branch.branchName),
      branch.artifactId
    );
  }
  return idByKey;
}
