"use client";

import type {
  UpdateUserInput,
  User,
  UserContributionHeatmap,
  UserProfileHeadline,
  UserProfileMilestones,
  UserProfileStanding,
} from "@repo/api/src/types/user";
import {
  type UseQueryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useApiClient } from "../../shared/api/use-api-client";
import { buildSearchParams } from "../../shared/lib/format-utils";

export type UserStatsFilters = {
  startDate?: string;
};

export const userKeys = {
  all: ["users"] as const,
  lists: () => [...userKeys.all, "list"] as const,
  organizationUsers: () => [...userKeys.lists(), "organization"] as const,
  currentUser: () => [...userKeys.all, "current"] as const,
  detail: (userId: string) => [...userKeys.all, "detail", userId] as const,
  stats: (userId: string, filters: UserStatsFilters = {}) =>
    [...userKeys.all, "stats", userId, filters] as const,

  headline: (userId: string, filters: UserStatsFilters = {}) =>
    [...userKeys.all, "headline", userId, filters] as const,

  contributions: (userId: string) =>
    [...userKeys.all, "contributions", userId] as const,

  standing: (userId: string) => [...userKeys.all, "standing", userId] as const,

  milestones: (userId: string) =>
    [...userKeys.all, "milestones", userId] as const,
};

export function useCurrentUser(
  options?: Omit<UseQueryOptions<User>, "queryKey" | "queryFn">
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: userKeys.currentUser(),
    queryFn: () => apiClient.get<User>("/me"),
    staleTime: 5 * 60 * 1000,
    ...options,
  });
}

export function useOrganizationUsers(
  options?: Omit<UseQueryOptions<User[]>, "queryKey" | "queryFn">
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: userKeys.organizationUsers(),
    queryFn: () => apiClient.get<User[]>("/users"),
    ...options,
  });
}

export function useUser(
  userId: string,
  options?: Omit<UseQueryOptions<User>, "queryKey" | "queryFn">
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: userKeys.detail(userId),
    queryFn: () => apiClient.get<User>(`/users/${userId}`),
    enabled: !!userId,
    ...options,
  });
}

export function useUserProfileHeadline(
  userId: string,
  filters: UserStatsFilters = {},
  options?: Omit<UseQueryOptions<UserProfileHeadline>, "queryKey" | "queryFn">
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: userKeys.headline(userId, filters),
    queryFn: () => {
      const qs = buildSearchParams(filters).toString();
      return apiClient.get<UserProfileHeadline>(
        `/users/${userId}/stats/headline${qs ? `?${qs}` : ""}`
      );
    },
    staleTime: 5 * 60 * 1000,
    enabled: !!userId,
    ...options,
  });
}

export function useUserContributionHeatmap(
  userId: string,
  options?: Omit<
    UseQueryOptions<UserContributionHeatmap>,
    "queryKey" | "queryFn"
  >
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: userKeys.contributions(userId),
    queryFn: () =>
      apiClient.get<UserContributionHeatmap>(`/users/${userId}/contributions`),
    staleTime: 5 * 60 * 1000,
    enabled: !!userId,
    ...options,
  });
}

export function useUserProfileStanding(
  userId: string,
  options?: Omit<UseQueryOptions<UserProfileStanding>, "queryKey" | "queryFn">
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: userKeys.standing(userId),
    queryFn: () =>
      apiClient.get<UserProfileStanding>(`/users/${userId}/standing`),
    staleTime: 5 * 60 * 1000,
    enabled: !!userId,
    ...options,
  });
}

export function useUserProfileMilestones(
  userId: string,
  options?: Omit<UseQueryOptions<UserProfileMilestones>, "queryKey" | "queryFn">
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: userKeys.milestones(userId),
    queryFn: () =>
      apiClient.get<UserProfileMilestones>(`/users/${userId}/milestones`),
    staleTime: 5 * 60 * 1000,
    enabled: !!userId,
    ...options,
  });
}

export function useUpdateUser() {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: (input: UpdateUserInput) => {
      const { id, ...body } = input;
      return apiClient.put<User>(`/users/${id}`, body);
    },
    onSuccess: (_data, input) => {
      queryClient.invalidateQueries({ queryKey: userKeys.organizationUsers() });
      queryClient.invalidateQueries({ queryKey: userKeys.currentUser() });
      queryClient.invalidateQueries({ queryKey: userKeys.detail(input.id) });
    },
  });
}
