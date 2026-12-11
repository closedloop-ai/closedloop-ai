import { ArtifactType } from "@repo/api/src/types/artifact";
import { GitHubPRState } from "@repo/api/src/types/github";
import { v7 as uuidv7 } from "uuid";
import { chunksOf } from "@/lib/chunks-of";
import type { AgentSessionUpsertTx } from "../records";
import { bindParameterChunkSize } from "../write-chunking";
import type { SessionBranchRepositoryAuthority } from "./repository-authority";

export async function ensureInternalBranchActivityTargets(
  tx: AgentSessionUpsertTx,
  input: {
    organizationId: string;
    targets: readonly {
      repositoryAuthority: SessionBranchRepositoryAuthority | undefined;
      repositoryFullName: string;
      branchName: string;
    }[];
  }
): Promise<Map<string, string>> {
  const targets = [
    ...new Map(
      input.targets
        .filter(
          (target) =>
            target.repositoryAuthority !== undefined &&
            !target.repositoryAuthority.identityConflict
        )
        .map((target) => [internalBranchTargetIdentity(target), target])
    ).values(),
  ].sort((left, right) =>
    internalBranchTargetIdentity(left).localeCompare(
      internalBranchTargetIdentity(right)
    )
  );
  if (targets.length === 0) {
    return new Map();
  }
  const lockKeys = targets
    .map((target) =>
      internalBranchTargetLockKey(
        input.organizationId,
        target.repositoryFullName,
        target.branchName
      )
    )
    .sort();
  for (const lockKey of lockKeys) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
  }
  const existing = await findBranchDetails(tx, input.organizationId, targets);
  const artifactIdByIdentity = new Map(
    existing.map((branch) => [
      internalBranchTargetIdentity(branch),
      branch.artifactId,
    ])
  );
  const missing = targets
    .filter(
      (target) =>
        !artifactIdByIdentity.has(internalBranchTargetIdentity(target))
    )
    .map((target) => ({ target, artifactId: uuidv7() }));
  if (missing.length === 0) {
    return artifactIdByIdentity;
  }
  for (const chunk of chunksOf(missing, ARTIFACT_INSERT_CHUNK_SIZE)) {
    await tx.artifact.createMany({
      data: chunk.map(({ target, artifactId }) => ({
        id: artifactId,
        type: ArtifactType.Branch,
        organizationId: input.organizationId,
        name: target.branchName,
        status: GitHubPRState.Open,
        externalUrl: `https://github.com/${target.repositoryFullName}/tree/${encodeURIComponent(target.branchName)}`,
      })),
    });
  }
  for (const chunk of chunksOf(missing, BRANCH_DETAIL_INSERT_CHUNK_SIZE)) {
    await tx.branchDetail.createMany({
      data: chunk.map(({ target, artifactId }) => ({
        artifactId,
        organizationId: input.organizationId,
        repositoryId: target.repositoryAuthority?.repositoryId ?? null,
        repositoryFullName: target.repositoryFullName,
        branchName: target.branchName,
      })),
      skipDuplicates: true,
    });
  }
  const settled = await findBranchDetails(
    tx,
    input.organizationId,
    missing.map(({ target }) => target)
  );
  for (const branch of settled) {
    artifactIdByIdentity.set(
      internalBranchTargetIdentity(branch),
      branch.artifactId
    );
  }
  const settledArtifactIds = new Set(
    settled.map((branch) => branch.artifactId)
  );
  const orphanedArtifactIds = missing
    .map(({ artifactId }) => artifactId)
    .filter((artifactId) => !settledArtifactIds.has(artifactId));
  for (const chunk of chunksOf(orphanedArtifactIds, ORPHAN_DELETE_CHUNK_SIZE)) {
    await tx.artifact.deleteMany({ where: { id: { in: chunk } } });
  }
  return artifactIdByIdentity;
}

async function findBranchDetails(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  targets: readonly { repositoryFullName: string; branchName: string }[]
): Promise<
  { artifactId: string; repositoryFullName: string; branchName: string }[]
> {
  const rows: {
    artifactId: string;
    repositoryFullName: string;
    branchName: string;
  }[] = [];
  for (const chunk of chunksOf(targets, BRANCH_DETAIL_LOOKUP_CHUNK_SIZE)) {
    rows.push(
      ...(await tx.branchDetail.findMany({
        where: {
          organizationId,
          OR: chunk.map((target) => ({
            repositoryFullName: target.repositoryFullName,
            branchName: target.branchName,
          })),
        },
        select: {
          artifactId: true,
          repositoryFullName: true,
          branchName: true,
        },
      }))
    );
  }
  return rows;
}

function internalBranchTargetLockKey(
  organizationId: string,
  repositoryFullName: string,
  branchName: string
): string {
  return `iss-6230:internal-branch-target:${organizationId}:${repositoryFullName}:${branchName}`;
}

function internalBranchTargetIdentity(target: {
  repositoryFullName: string;
  branchName: string;
}): string {
  return `${target.repositoryFullName}\u0000${target.branchName}`;
}

const BRANCH_DETAIL_LOOKUP_CHUNK_SIZE = bindParameterChunkSize(2, 1);
const ARTIFACT_COLUMN_COUNT = 17;
const BRANCH_DETAIL_COLUMN_COUNT = 50;
const ARTIFACT_INSERT_CHUNK_SIZE = bindParameterChunkSize(
  ARTIFACT_COLUMN_COUNT,
  0
);
const BRANCH_DETAIL_INSERT_CHUNK_SIZE = bindParameterChunkSize(
  BRANCH_DETAIL_COLUMN_COUNT,
  0
);
const ORPHAN_DELETE_CHUNK_SIZE = bindParameterChunkSize(1, 0);
