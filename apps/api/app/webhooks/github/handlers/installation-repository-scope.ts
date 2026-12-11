import { GitHubInstallationStatus } from "@repo/database";

export function activeInstallationRepositoryWhere(input: {
  githubRepoId: string;
  fullName: string;
  installationId?: string;
}) {
  return {
    githubRepoId: input.githubRepoId,
    fullName: input.fullName,
    removedAt: null,
    installation: {
      ...(input.installationId ? { installationId: input.installationId } : {}),
      status: GitHubInstallationStatus.ACTIVE,
    },
  };
}
