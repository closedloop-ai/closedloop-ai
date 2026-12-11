import type { JsonObject } from "@repo/api/src/types/common";
import {
  getProjectSettings,
  type RepositoryOverrides,
  resolveProjectRepoDefaults,
} from "@repo/api/src/types/project";
import type { TeamRepository } from "@repo/api/src/types/teams";
import { teamsService } from "@/app/teams/service";

export type ResolvedProjectPrimaryRepo = {
  installationRepositoryId: string;
  fullName: string;
};

export type ResolvedProjectRepoDefaults = {
  override: RepositoryOverrides;
  primary: ResolvedProjectPrimaryRepo;
  teamRepos: TeamRepository[];
};

export async function loadProjectRepoDefaults(input: {
  projectId: string;
  organizationId: string;
  projectSettings: JsonObject;
}): Promise<ResolvedProjectRepoDefaults | null> {
  const { projectId, organizationId, projectSettings } = input;
  const [teamRepos, teamCount] = await Promise.all([
    teamsService.getRepositoriesByProject(projectId, organizationId),
    teamsService.countTeamsForProject(projectId, organizationId),
  ]);
  const settings = getProjectSettings(projectSettings);

  const override = resolveProjectRepoDefaults({
    projectSettings: settings,
    teamRepos: teamRepos.map((r) => ({
      installationRepositoryId: r.installationRepositoryId,
      isDefaultSelected: r.isDefaultSelected,
      isPrimary: r.isPrimary,
    })),
    teamCount,
  });
  if (!override) {
    return null;
  }

  const primaryFromPool = teamRepos.find(
    (r) => r.installationRepositoryId === override.primaryRepoId
  );
  if (primaryFromPool) {
    return {
      override,
      primary: {
        installationRepositoryId: primaryFromPool.installationRepositoryId,
        fullName: primaryFromPool.repository.fullName,
      },
      teamRepos,
    };
  }

  throw new Error(
    "Invariant: resolveProjectRepoDefaults returned an override whose primary is not in the team pool"
  );
}
