"use client";

import type {
  GetBranchesResponse,
  GitHubBranch,
} from "@repo/api/src/types/github";
import { useQueries } from "@tanstack/react-query";
import { useApiClient } from "../../shared/api/use-api-client";
import { githubKeys } from "./use-github-integration";

type UseDefaultBranchesArgs = {
  repoIds: string[];
  enabled?: boolean;
};

type UseDefaultBranchesResult = {
  branchByRepoId: Record<string, string>;
  branchesByRepoId: Record<string, GitHubBranch[]>;
  isLoading: boolean;
};

export function useDefaultBranches({
  repoIds,
  enabled = true,
}: UseDefaultBranchesArgs): UseDefaultBranchesResult {
  const apiClient = useApiClient();

  return useQueries({
    queries: repoIds.map((repoId) => ({
      queryKey: githubKeys.branches(repoId),
      queryFn: () =>
        apiClient.get<GetBranchesResponse>(
          `/integrations/github/repositories/${repoId}/branches`
        ),
      enabled: enabled && repoIds.length > 0,
    })),
    combine: (results) => {
      const branchByRepoId: Record<string, string> = {};
      const branchesByRepoId: Record<string, GitHubBranch[]> = {};
      results.forEach((result, idx) => {
        const id = repoIds[idx];
        const branches = result.data?.branches ?? [];
        if (result.data) {
          branchesByRepoId[id] = branches;
        }
        const def = branches.find((b) => b.isDefault);
        if (def) {
          branchByRepoId[id] = def.name;
        }
      });
      return {
        branchByRepoId,
        branchesByRepoId,
        isLoading: results.some((r) => r.isLoading),
      };
    },
  });
}
