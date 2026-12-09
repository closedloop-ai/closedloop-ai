"use client";

import type { Priority } from "@repo/api/src/types/common";
import {
  type CreateProjectInput,
  type FavoriteResponse,
  ProjectStatus,
  type ProjectWithDetails,
  type UpdateProjectInput,
} from "@repo/api/src/types/project";
import { toast } from "@repo/design-system/components/ui/sonner";
import {
  type UseQueryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback } from "react";
import { ApiError } from "../../shared/api/api-error";
import { useApiClient } from "../../shared/api/use-api-client";
import { STATUS_UPDATED_TOAST } from "../../shared/lib/status-updated-toast";
import {
  type MutationToastOptions,
  mutationToastMeta,
  toastMutationError,
} from "../../shared/query/query-client";
import { projectKeys } from "./project-keys";

export type ProjectListFilters = {
  status?: ProjectStatus[];
  excludeStatus?: ProjectStatus[];
  recencyDays?: number;
};

export function useProjects(
  teamId?: string,
  options?: Omit<UseQueryOptions<ProjectWithDetails[]>, "queryKey" | "queryFn">,
  filters?: ProjectListFilters
) {
  const apiClient = useApiClient();
  const normalizedFilters = normalizeProjectListFilters(filters);

  return useQuery({
    queryKey: projectKeys.list({ teamId, ...normalizedFilters }),
    queryFn: () => {
      const query = buildProjectListQuery(teamId, normalizedFilters);
      return apiClient.get<ProjectWithDetails[]>(`/projects${query}`);
    },
    ...options,
  });
}

export function useProjectsByTeam(
  teamId: string,
  options?: Omit<UseQueryOptions<ProjectWithDetails[]>, "queryKey" | "queryFn">,
  filters?: ProjectListFilters
) {
  const apiClient = useApiClient();
  const normalizedFilters = normalizeProjectListFilters(filters);

  return useQuery({
    queryKey: projectKeys.list({ teamId, ...normalizedFilters }),
    queryFn: () => readProjectList(apiClient, teamId, normalizedFilters),
    enabled: !!teamId,
    ...options,
  });
}

export function useProject(
  id: string,
  options?: Omit<UseQueryOptions<ProjectWithDetails>, "queryKey" | "queryFn">
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: projectKeys.detail(id),
    queryFn: () => apiClient.get<ProjectWithDetails>(`/projects/${id}`),
    enabled: !!id,
    ...options,
  });
}

export function useCreateProject() {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: (input: CreateProjectInput) =>
      apiClient.post<ProjectWithDetails>("/projects", {
        ...input,
        targetDate: input.targetDate?.toISOString(),
      }),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: projectKeys.lists() });
      if (result.teams.length) {
        queryClient.invalidateQueries({
          queryKey: projectKeys.recent(result.teams[0].id),
        });
      }
    },
  });
}

export function useUpdateProject() {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: (input: UpdateProjectMutationInput) => {
      const {
        id,
        targetDate,
        lastIndexedAt,
        recoverableErrorOwner: _recoverableErrorOwner,
        suppressErrorToast: _suppressErrorToast,
        ...data
      } = input;
      return apiClient.put<ProjectWithDetails>(`/projects/${id}`, {
        ...data,
        ...(targetDate !== undefined && {
          targetDate: wireNullableDate(targetDate),
        }),
        ...(lastIndexedAt !== undefined && {
          lastIndexedAt: wireNullableDate(lastIndexedAt),
        }),
      });
    },
    onError: (error, input) => {
      if (
        input.suppressErrorToast !== true &&
        input.recoverableErrorOwner?.() !== true
      ) {
        toastMutationError(error);
      }
    },
    onSettled: (result, _error, input) => {
      queryClient.invalidateQueries({ queryKey: projectKeys.lists() });
      queryClient.invalidateQueries({
        queryKey: projectKeys.detail(input.id),
      });
      if (result?.slug) {
        queryClient.invalidateQueries({
          queryKey: projectKeys.bySlug(result.slug),
        });
      }
      if (result?.teams.length) {
        queryClient.invalidateQueries({
          queryKey: projectKeys.recent(result.teams[0].id),
        });
      }
    },
  });
}

export function useDeleteProject() {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: (id: string) =>
      apiClient.delete<{ deleted: true }>(`/projects/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: projectKeys.all });
    },
  });
}

export function useUpdateProjectAssignee(
  options?: Readonly<MutationToastOptions>
) {
  const updateProject = useUpdateProject();

  return useMutation({
    meta: mutationToastMeta(options),
    mutationFn: ({
      projectId,
      assigneeId,
    }: {
      projectId: string;
      assigneeId: string | null;
    }) =>
      updateProject.mutateAsync({
        id: projectId,
        assigneeId,
        ...silencedUpdate(options),
      }),
  });
}

export function useUpdateProjectTargetDate() {
  const updateProject = useUpdateProject();

  return useMutation({
    meta: { suppressDefaultErrorToast: true },
    mutationFn: ({
      projectId,
      recoverableErrorOwner,
      targetDate,
    }: UpdateProjectTargetDateInput) =>
      updateProject.mutateAsync({
        id: projectId,
        targetDate,
        ...(recoverableErrorOwner ? { recoverableErrorOwner } : {}),
      }),
  });
}

export function useUpdateProjectPriority(
  options?: Readonly<MutationToastOptions>
) {
  const updateProject = useUpdateProject();

  return useMutation({
    meta: mutationToastMeta(options),
    mutationFn: ({
      projectId,
      priority,
    }: {
      projectId: string;
      priority: Priority | null;
    }) =>
      updateProject.mutateAsync({
        id: projectId,
        priority,
        ...silencedUpdate(options),
      }),
  });
}

export function useUpdateProjectStatus(
  options?: Readonly<MutationToastOptions>
) {
  const queryClient = useQueryClient();
  const updateProject = useUpdateProject();

  return useMutation({
    meta: mutationToastMeta(options),
    mutationFn: ({
      projectId,
      status,
    }: {
      projectId: string;
      status: ProjectStatus;
    }) =>
      updateProject.mutateAsync({
        id: projectId,
        status,
        ...silencedUpdate(options),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: projectKeys.favorites() });
    },
  });
}

export function useFavoriteProjects(
  options?: Omit<UseQueryOptions<ProjectWithDetails[]>, "queryKey" | "queryFn">
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: projectKeys.favorites(),
    queryFn: () => apiClient.get<ProjectWithDetails[]>("/projects/favorites"),
    ...options,
  });
}

export function useIsFavorite(projectId: string): boolean {
  const { data: favorites } = useFavoriteProjects();
  return favorites?.some((f) => f.id === projectId) ?? false;
}

export function useFavoriteProject(options?: Readonly<MutationToastOptions>) {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    meta: mutationToastMeta(options),
    mutationFn: (projectId: string) =>
      apiClient.post<FavoriteResponse>(`/projects/${projectId}/favorite`, {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: projectKeys.favorites() });
    },
  });
}

export function useUnfavoriteProject(options?: Readonly<MutationToastOptions>) {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    meta: mutationToastMeta(options),
    mutationFn: (projectId: string) =>
      apiClient.delete<FavoriteResponse>(`/projects/${projectId}/favorite`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: projectKeys.favorites() });
    },
  });
}

export function useToggleFavorite() {
  const favorite = useFavoriteProject();
  const unfavorite = useUnfavoriteProject();

  return useMutation({
    mutationFn: ({
      projectId,
      isFavorite,
    }: {
      projectId: string;
      isFavorite: boolean;
    }) => {
      if (isFavorite) {
        return unfavorite.mutateAsync(projectId);
      }
      return favorite.mutateAsync(projectId);
    },
  });
}

function normalizeProjectListFilters(
  filters?: ProjectListFilters
): ProjectListFilters {
  return {
    ...(filters?.status
      ? { status: normalizeProjectStatuses(filters.status) }
      : {}),
    ...(filters?.excludeStatus
      ? { excludeStatus: normalizeProjectStatuses(filters.excludeStatus) }
      : {}),
    ...(filters?.recencyDays === undefined
      ? {}
      : { recencyDays: filters.recencyDays }),
  };
}

type ProjectStatusHandlerOptions = {
  onArchived?: (projectId: string) => void;
  showUndoOnUnarchive?: boolean;
};

export function useProjectStatusHandler(
  options: ProjectStatusHandlerOptions = {}
) {
  const mutation = useUpdateProjectStatus();

  const handleUpdateStatus = useCallback(
    (
      projectId: string,
      status: ProjectStatus,
      previousStatus: ProjectStatus
    ) => {
      mutation.mutate(
        { projectId, status },
        {
          onSuccess: () => {
            if (status === ProjectStatus.Archived) {
              toast.success("Project archived", {
                action: {
                  label: "Undo",
                  onClick: () => {
                    mutation.mutate({
                      projectId,
                      status: previousStatus,
                    });
                  },
                },
              });
              options.onArchived?.(projectId);
              return;
            }

            if (previousStatus !== ProjectStatus.Archived) {
              toast.success(STATUS_UPDATED_TOAST);
              return;
            }

            if (options.showUndoOnUnarchive) {
              toast.success("Project unarchived", {
                action: {
                  label: "Undo",
                  onClick: () => {
                    mutation.mutate({
                      projectId,
                      status: ProjectStatus.Archived,
                    });
                  },
                },
              });
            } else {
              toast.success("Project unarchived");
            }
          },
        }
      );
    },
    [mutation, options]
  );

  return { handleUpdateStatus, isPending: mutation.isPending };
}

function normalizeProjectStatuses(statuses: ProjectStatus[]): ProjectStatus[] {
  return [...new Set(statuses)].sort();
}

function buildProjectListQuery(teamId?: string, filters?: ProjectListFilters) {
  const searchParams = new URLSearchParams();
  if (teamId) {
    searchParams.set("teamId", teamId);
  }
  if (filters?.status?.length) {
    searchParams.set("status", filters.status.join(","));
  }
  if (filters?.excludeStatus?.length) {
    searchParams.set("excludeStatus", filters.excludeStatus.join(","));
  }
  if (filters?.recencyDays !== undefined) {
    searchParams.set("recencyDays", String(filters.recencyDays));
  }

  const query = searchParams.toString();
  return query ? `?${query}` : "";
}

type UpdateProjectTargetDateInput = {
  projectId: string;
  targetDate: Date | null;
  recoverableErrorOwner?: () => boolean;
};

type UpdateProjectMutationInput = UpdateProjectInput & {
  recoverableErrorOwner?: () => boolean;
  suppressErrorToast?: boolean;
};

function silencedUpdate(
  options: Readonly<MutationToastOptions> | undefined
): Pick<UpdateProjectMutationInput, "suppressErrorToast"> {
  return options?.suppressDefaultErrorToast ? { suppressErrorToast: true } : {};
}

async function readProjectList(
  apiClient: Pick<ReturnType<typeof useApiClient>, "get">,
  teamId: string,
  filters: ProjectListFilters
): Promise<ProjectWithDetails[]> {
  const { recencyDays, ...unwindowed } = filters;
  try {
    return await apiClient.get<ProjectWithDetails[]>(
      `/projects${buildProjectListQuery(teamId, filters)}`
    );
  } catch (error) {
    if (
      recencyDays === undefined ||
      !(error instanceof ApiError) ||
      error.status !== HTTP_BAD_REQUEST
    ) {
      throw error;
    }
    const projects = await apiClient.get<ProjectWithDetails[]>(
      `/projects${buildProjectListQuery(teamId, unwindowed)}`
    );
    const since = Date.now() - recencyDays * MILLISECONDS_PER_DAY;
    return projects.filter(
      (project) => new Date(project.updatedAt).getTime() >= since
    );
  }
}

const HTTP_BAD_REQUEST = 400;
const MILLISECONDS_PER_DAY = 86_400_000;

function wireNullableDate(date: Date | null): string | null {
  return date === null ? null : date.toISOString();
}
