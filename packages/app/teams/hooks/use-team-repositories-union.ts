"use client";

import type { ResolverTeamRepo } from "@repo/api/src/types/project";
import type { TeamRepository } from "@repo/api/src/types/teams";
import { useQueries } from "@tanstack/react-query";
import { useApiClient } from "../../shared/api/use-api-client";
import { teamKeys } from "./use-teams";

type UseTeamRepositoriesUnionOptions = {
  teamIds: string[];
  enabled?: boolean;
};

export type TeamRepoWithTeamId = TeamRepository & { teamId: string };

export function toResolverTeamRepo(r: TeamRepoWithTeamId): ResolverTeamRepo {
  return {
    installationRepositoryId: r.installationRepositoryId,
    isDefaultSelected: r.isDefaultSelected,
    isPrimary: r.isPrimary,
  };
}

type UseTeamRepositoriesUnionResult = {
  repositories: TeamRepoWithTeamId[];
  isLoading: boolean;
  error: string | null;
};

function dedupeByInstallationId(
  rowSets: TeamRepository[][],
  teamIds: string[]
): TeamRepoWithTeamId[] {
  const seen = new Set<string>();
  const out: TeamRepoWithTeamId[] = [];
  for (let i = 0; i < rowSets.length; i++) {
    const teamId = teamIds[i];
    for (const row of rowSets[i]) {
      if (seen.has(row.installationRepositoryId)) {
        continue;
      }
      seen.add(row.installationRepositoryId);
      out.push({ ...row, teamId });
    }
  }
  return out;
}

export function useTeamRepositoriesUnion({
  teamIds,
  enabled = true,
}: UseTeamRepositoriesUnionOptions): UseTeamRepositoriesUnionResult {
  const apiClient = useApiClient();

  return useQueries({
    queries: teamIds.map((teamId) => ({
      queryKey: teamKeys.repositories(teamId),
      queryFn: () =>
        apiClient.get<TeamRepository[]>(`/teams/${teamId}/repositories`),
      enabled: enabled && teamIds.length > 0,
    })),
    combine: (results) => ({
      repositories: dedupeByInstallationId(
        results.map((r) => r.data ?? []),
        teamIds
      ),
      isLoading: results.some((r) => r.isLoading),
      error: results.some((r) => r.isError)
        ? TEAM_REPOSITORIES_LOAD_FAILURE
        : null,
    }),
  });
}

export const TEAM_REPOSITORIES_LOAD_FAILURE =
  "We couldn't load this team's repositories. Reload the page to try again.";
