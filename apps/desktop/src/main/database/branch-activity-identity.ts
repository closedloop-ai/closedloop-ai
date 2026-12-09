import { normalizeRepoFullName } from "@repo/api/src/types/branch-repository";
import type { BranchCanonicalActivityKey } from "./branch-activity-read.js";

export type NormalizedBranchActivityScope = {
  repoFullName: string;
  branchName: string;
};

export const MAX_BRANCH_ACTIVITY_REPOSITORY_LENGTH = 200;

export const MAX_BRANCH_ACTIVITY_NAME_LENGTH = 300;

export function normalizeActivityRepository(
  value: unknown
): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const normalized = normalizeRepoFullName(value);
  return REPOSITORY_FULL_NAME_RE.test(normalized) &&
    normalized.length <= MAX_BRANCH_ACTIVITY_REPOSITORY_LENGTH
    ? normalized
    : undefined;
}

export function normalizeActivityBranchName(
  value: unknown
): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const normalized = value.trim();
  return normalized.length > 0 &&
    normalized.length <= MAX_BRANCH_ACTIVITY_NAME_LENGTH
    ? normalized
    : undefined;
}

export function branchActivityLookupKey(
  branch: NormalizedBranchActivityScope
): string {
  return `${branch.repoFullName}\u0000${branch.branchName}`;
}

export function normalizeBranchActivityScopes(
  branchKeys: readonly BranchCanonicalActivityKey[]
): NormalizedBranchActivityScope[] {
  const scopes = new Map<string, NormalizedBranchActivityScope>();
  for (const branch of branchKeys) {
    const repoFullName = normalizeActivityRepository(branch.repoFullName);
    const branchName = normalizeActivityBranchName(branch.branchName);
    if (!(repoFullName && branchName)) {
      continue;
    }
    const scope = { repoFullName, branchName };
    scopes.set(branchActivityLookupKey(scope), scope);
  }
  return [...scopes.values()];
}

const REPOSITORY_FULL_NAME_RE = /^[^/\s]+\/[^/\s]+$/;
