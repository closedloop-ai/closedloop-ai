import { normalizeRepoFullName } from "@repo/api/src/types/branch-repository";
import { withDb } from "@repo/database";
import { readCloudBranchCanonicalPullRequests } from "@/app/branches/branch-canonical-pull-request-cloud";

export async function canonicalPullRequestRefs(
  organizationId: string,
  branchIds: readonly string[]
): Promise<Map<string, string>> {
  const canonical = await withDb((db) =>
    readCloudBranchCanonicalPullRequests(db, organizationId, branchIds)
  );
  const refs = new Map<string, string>();
  for (const [branchId, pullRequest] of canonical) {
    if (pullRequest.repositoryFullName) {
      refs.set(
        pullRequestRefKey(pullRequest.repositoryFullName, pullRequest.number),
        branchId
      );
    }
  }
  return refs;
}

export function pullRequestRefKey(repository: string, number: number): string {
  return `${normalizeRepoFullName(repository)}#${number}`;
}
