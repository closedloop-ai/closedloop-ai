"use client";

import type {
  BulkRankArtifactsRequest,
  BulkRankArtifactsResponse,
  ProjectRankStateResponse,
} from "@repo/api/src/types/project-artifact-bulk-rank";
import {
  type UseQueryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { ApiError } from "../../shared/api/api-error";
import { useApiClient } from "../../shared/api/use-api-client";
import { projectTreeKeys } from "./project-tree-keys";

export const projectRankKeys = {
  all: ["project-rank"] as const,
  state: (projectId: string) =>
    [...projectRankKeys.all, projectId, "state"] as const,
};

export function useProjectRankState(
  projectId: string,
  options?: Omit<
    UseQueryOptions<ProjectRankStateResponse>,
    "queryKey" | "queryFn"
  >
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: projectRankKeys.state(projectId),
    queryFn: () =>
      apiClient.get<ProjectRankStateResponse>(
        `/projects/${projectId}/artifacts/rank`
      ),
    enabled: !!projectId,
    staleTime: 0,
    ...options,
  });
}

export function useBulkRankArtifacts(projectId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation<
    BulkRankArtifactsResponse,
    Error,
    BulkRankArtifactsRequest
  >({
    mutationFn: (body) =>
      apiClient.post<BulkRankArtifactsResponse>(
        `/projects/${projectId}/artifacts/rank`,
        body
      ),
    onSettled: () => {
      queryClient.invalidateQueries({
        queryKey: projectTreeKeys.detail(projectId),
      });
      queryClient.invalidateQueries({
        queryKey: projectRankKeys.state(projectId),
      });
    },
  });
}

export function isBulkRankUnsupported(error: unknown): boolean {
  return error instanceof ApiError && error.isNotFound();
}
