import {
  ARTIFACT_LINKED_BRANCHES_MAX_IDS,
  ARTIFACT_LINKED_BRANCHES_ROUTE,
  type ArtifactLinkedBranch,
  normalizeArtifactLinkedBranchesResponse,
} from "@repo/api/src/types/artifact-linked-branches";
import { ApiError } from "@repo/app/shared/api/api-error";

export const ISSUE_BRANCH_COLUMN_ID = "branch";

type LinkedBranchesHttpClient = {
  get(path: string): Promise<unknown>;
};

export async function readArtifactLinkedBranches(
  api: LinkedBranchesHttpClient,
  artifactIds: readonly string[]
): Promise<ReadonlyMap<string, readonly ArtifactLinkedBranch[]>> {
  const uniqueIds = [...new Set(artifactIds)];
  const branches = new Map<string, readonly ArtifactLinkedBranch[]>();
  for (
    let start = 0;
    start < uniqueIds.length;
    start += ARTIFACT_LINKED_BRANCHES_MAX_IDS
  ) {
    const ids = uniqueIds.slice(
      start,
      start + ARTIFACT_LINKED_BRANCHES_MAX_IDS
    );
    const params = new URLSearchParams();
    for (const id of ids) {
      params.append("artifactIds", id);
    }
    let raw: unknown;
    try {
      raw = await api.get(
        `${ARTIFACT_LINKED_BRANCHES_ROUTE}?${params.toString()}`
      );
    } catch (error) {
      if (
        error instanceof ApiError &&
        ROUTE_ABSENT_STATUSES.has(error.status)
      ) {
        return branches;
      }
      throw error;
    }
    const requested = new Set(ids);
    for (const entry of normalizeArtifactLinkedBranchesResponse(raw).results) {
      if (requested.has(entry.artifactId)) {
        branches.set(entry.artifactId, entry.branches);
      }
    }
  }
  return branches;
}

const ROUTE_ABSENT_STATUSES: ReadonlySet<number> = new Set([
  404, 405, 410, 501,
]);
