import {
  parseRepositoryFullName,
  type RepositoryIdentity,
} from "@repo/api/src/types/branch-repository";

export function requireRepositoryIdentity(
  fullName: string
): RepositoryIdentity {
  const identity = parseRepositoryFullName(fullName);
  if (!identity) {
    throw new Error("Invalid repository fullName format");
  }
  return identity;
}
