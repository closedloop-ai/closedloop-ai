import { ArtifactType } from "@repo/api/src/types/artifact";
import type {
  ArtifactLinkedBranch,
  ArtifactLinkedBranchesEntry,
} from "@repo/api/src/types/artifact-linked-branches";
import type { GitHubPRState } from "@repo/api/src/types/github-status";
import { type Prisma, withDb } from "@repo/database";
import {
  branchPullRequestDetailOrderBy,
  branchPullRequestSummarySelect,
} from "@/app/branches/branch-pull-request-summary-select";
import { selectLinkedBranchPullRequest } from "@/app/branches/linked-branch-selected-pull-request";
import { ENDPOINT_ID_CHUNK_SIZE } from "./link-projections";

export const artifactLinkedBranchService = {
  async findLinkedBranches(
    organizationId: string,
    artifactIds: readonly string[]
  ): Promise<ArtifactLinkedBranchesEntry[]> {
    const requested = [...new Set(artifactIds)];
    if (requested.length === 0) {
      return [];
    }
    const links = await withDb((db) =>
      db.artifactLink.findMany({
        where: {
          organizationId,
          OR: [
            {
              sourceId: { in: requested },
              target: { type: ArtifactType.Branch, organizationId },
            },
            {
              targetId: { in: requested },
              source: { type: ArtifactType.Branch, organizationId },
            },
          ],
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { sourceId: true, targetId: true },
      })
    );
    const requestedIds = new Set(requested);
    const branchIdsByArtifact = new Map<string, string[]>(
      requested.map((id) => [id, []])
    );
    const attribute = (artifactId: string, branchId: string) => {
      const branchIds = branchIdsByArtifact.get(artifactId);
      if (branchIds && !branchIds.includes(branchId)) {
        branchIds.push(branchId);
      }
    };
    for (const { sourceId, targetId } of links) {
      if (requestedIds.has(sourceId)) {
        attribute(sourceId, targetId);
      }
      if (requestedIds.has(targetId)) {
        attribute(targetId, sourceId);
      }
    }
    const branchById = await readLinkedBranches(organizationId, [
      ...new Set([...branchIdsByArtifact.values()].flat()),
    ]);
    return requested.map((artifactId) => ({
      artifactId,
      branches: (branchIdsByArtifact.get(artifactId) ?? []).flatMap(
        (branchId) => {
          const branch = branchById.get(branchId);
          return branch ? [branch] : [];
        }
      ),
    }));
  },
};

const linkedBranchArtifactSelect = {
  id: true,
  branch: {
    select: {
      repositoryId: true,
      repositoryFullName: true,
      repository: { select: { fullName: true, githubRepoId: true } },
      currentPullRequestDetail: { select: { number: true, prState: true } },
    },
  },
  pullRequestDetails: {
    orderBy: branchPullRequestDetailOrderBy,
    select: branchPullRequestSummarySelect,
  },
} satisfies Prisma.ArtifactSelect;

async function readLinkedBranches(
  organizationId: string,
  branchIds: readonly string[]
): Promise<ReadonlyMap<string, ArtifactLinkedBranch>> {
  const branches = new Map<string, ArtifactLinkedBranch>();
  for (
    let start = 0;
    start < branchIds.length;
    start += ENDPOINT_ID_CHUNK_SIZE
  ) {
    const idChunk = branchIds.slice(start, start + ENDPOINT_ID_CHUNK_SIZE);
    const rows = await withDb((db) =>
      db.artifact.findMany({
        where: {
          id: { in: idChunk },
          organizationId,
          type: ArtifactType.Branch,
        },
        select: linkedBranchArtifactSelect,
      })
    );
    for (const row of rows) {
      const { pullRequest } = selectLinkedBranchPullRequest(row);
      const pointer = row.branch?.currentPullRequestDetail ?? null;
      branches.set(row.id, {
        branchArtifactId: row.id,
        pullRequest: pullRequestOrPointer(pullRequest, pointer),
      });
    }
  }
  return branches;
}

function pullRequestOrPointer(
  selected: { number: number; prState: GitHubPRState | null } | null,
  pointer: { number: number; prState: GitHubPRState } | null
): ArtifactLinkedBranch["pullRequest"] {
  const shown = selected ?? pointer;
  return shown ? { number: shown.number, state: shown.prState } : null;
}
