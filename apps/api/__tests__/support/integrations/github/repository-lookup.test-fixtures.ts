import { GitHubInstallationStatus } from "@repo/database";
import { vi } from "vitest";
import { mockWithDbCall } from "@/__tests__/utils/db-helpers";

export const ORG_ID = "org-1";
export const GITHUB_INSTALLATION_ID = "gh-install-100";

export function makeRepoWithInstallation(overrides?: {
  orgId?: string;
  fullName?: string;
  removedAt?: Date | null;
  status?: string;
}) {
  return {
    id: "repo-1",
    fullName: overrides?.fullName ?? "org/repo",
    removedAt: overrides?.removedAt ?? null,
    installation: {
      organizationId: overrides?.orgId ?? ORG_ID,
      installationId: GITHUB_INSTALLATION_ID,
      status: overrides?.status ?? GitHubInstallationStatus.ACTIVE,
    },
  };
}

type RepoLookupWhere = {
  id?: string;
  removedAt?: Date | null;
  installation?: { organizationId?: string; status?: string };
};

export function mockRepoLookup(
  repo: ReturnType<typeof makeRepoWithInstallation> | null
) {
  const mockDb = {
    gitHubInstallationRepository: {
      findFirst: vi.fn((args?: { where?: RepoLookupWhere }) =>
        Promise.resolve(repoMatchesWhere(repo, args?.where) ? repo : null)
      ),
    },
  };
  mockWithDbCall(mockDb);
  return mockDb;
}

function repoMatchesWhere(
  repo: ReturnType<typeof makeRepoWithInstallation> | null,
  where: RepoLookupWhere | undefined
): boolean {
  if (!repo) {
    return false;
  }
  if (!where) {
    return true;
  }
  if (where.id !== undefined && where.id !== repo.id) {
    return false;
  }
  if (where.removedAt === null && repo.removedAt !== null) {
    return false;
  }
  const installation = where.installation;
  if (!installation) {
    return true;
  }
  if (
    installation.organizationId !== undefined &&
    installation.organizationId !== repo.installation.organizationId
  ) {
    return false;
  }
  return (
    installation.status === undefined ||
    installation.status === repo.installation.status
  );
}
