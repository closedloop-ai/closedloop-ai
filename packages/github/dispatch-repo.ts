import {
  parseRepositoryFullName,
  type RepositoryIdentity,
} from "@repo/api/src/types/branch-repository";

export function parseDispatchRepo(fullName: string): RepositoryIdentity {
  const identity = parseRepositoryFullName(fullName);
  if (!identity) {
    throw new Error("GITHUB_APP_DISPATCH_REPO must be exactly owner/repo");
  }
  return identity;
}
