"use client";

import type {
  ConfirmDifferentAccountResetResponse,
  CreatePublicRepositoryInput,
  DeletePublicRepositoryResponse,
  DisconnectGitHubResponse,
  GetRepositoriesResponse,
  GitHubIntegrationStatus,
  PublicRepositoryResponse,
} from "@repo/api/src/types/github";
import {
  type UseMutationOptions,
  type UseQueryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useApiClient } from "../../shared/api/use-api-client";

export const githubKeys = {
  all: ["github"] as const,
  status: () => [...githubKeys.all, "status"] as const,
  repositories: () => [...githubKeys.all, "repositories"] as const,
  branches: (repoId: string, limit?: number) =>
    [...githubKeys.all, "branches", repoId, ...(limit ? [limit] : [])] as const,
  backfill: () => [...githubKeys.all, "backfill"] as const,
};

export function useGitHubIntegrationStatus(
  options?: Omit<
    UseQueryOptions<GitHubIntegrationStatus>,
    "queryKey" | "queryFn"
  >
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: githubKeys.status(),
    queryFn: () =>
      apiClient.get<GitHubIntegrationStatus>("/integrations/github"),
    ...options,
  });
}

export function useGitHubRepositories(
  options?: Omit<
    UseQueryOptions<GetRepositoriesResponse>,
    "queryKey" | "queryFn"
  >
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: githubKeys.repositories(),
    queryFn: () =>
      apiClient.get<GetRepositoriesResponse>(
        "/integrations/github/repositories"
      ),
    ...options,
  });
}

export function useDisconnectGitHub(
  options?: Pick<
    UseMutationOptions<DisconnectGitHubResponse, Error, void>,
    "onError"
  >
) {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: () =>
      apiClient.delete<DisconnectGitHubResponse>("/integrations/github"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: githubKeys.all });
    },
    ...options,
  });
}

export function useConfirmDifferentAccountReset() {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: () =>
      apiClient.post<ConfirmDifferentAccountResetResponse>(
        "/integrations/github/connect/confirm-reset",
        {}
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: githubKeys.all });
    },
  });
}

export function useAddPublicRepository() {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: (input: CreatePublicRepositoryInput) =>
      apiClient.post<PublicRepositoryResponse>(
        "/integrations/github/public-repositories",
        input
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: githubKeys.repositories() });
    },
  });
}

export function useRemovePublicRepository() {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: (id: string) =>
      apiClient.delete<DeletePublicRepositoryResponse>(
        `/integrations/github/public-repositories?id=${id}`
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: githubKeys.repositories() });
    },
  });
}
