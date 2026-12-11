"use client";

import type {
  ApplyTagInput,
  BatchApplyTagInput,
  CreateTagInput,
  Tag,
  UpdateTagInput,
} from "@repo/api/src/types/tag";
import {
  type QueryClient,
  QueryClientContext,
  queryOptions,
  skipToken,
  type UseQueryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useContext } from "react";
import {
  invalidateTagWriteViewFamilies,
  refreshTagWriteViewFamilies,
} from "../../documents/hooks/bulk-artifact-invalidation";
import type { ApiClient } from "../../shared/api/create-api-client";
import { useApiClient } from "../../shared/api/use-api-client";
import {
  type MutationToastOptions,
  mutationToastMeta,
} from "../../shared/query/query-client";

export const tagKeys = {
  all: ["tags"] as const,
  lists: () => [...tagKeys.all, "list"] as const,
  list: (filters: Record<string, unknown>) =>
    [...tagKeys.lists(), filters] as const,
  details: () => [...tagKeys.all, "detail"] as const,
  detail: (id: string) => [...tagKeys.details(), id] as const,
};

type TagMutationQueryClientOption = { queryClient?: QueryClient };

export function useTags(
  options?: Omit<
    UseQueryOptions<Tag[], Error, Tag[], ReturnType<typeof tagKeys.list>>,
    "queryKey" | "queryFn"
  >
) {
  const apiClient = useApiClient();

  return useQuery({
    ...tagsListQuery(apiClient),
    ...options,
  });
}

export function useCreateTag(options?: Readonly<MutationToastOptions>) {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    meta: mutationToastMeta(options),
    mutationFn: (input: CreateTagInput) => apiClient.post<Tag>("/tags", input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: tagKeys.lists() });
    },
  });
}

export function useUpdateTag(
  options?: Readonly<MutationToastOptions & TagMutationQueryClientOption>
) {
  const { mutationQueryClient, invalidationTargets } = useTagWriteQueryClients(
    options?.queryClient
  );
  const apiClient = useApiClient();

  return useMutation(
    {
      meta: mutationToastMeta(options),
      mutationFn: ({ id, ...input }: UpdateTagInput & { id: string }) =>
        apiClient.patch<Tag>(`/tags/${id}`, input),
      onSuccess: () => {
        invalidateTagLists(invalidationTargets);
        invalidateTagWriteFamilies(invalidationTargets);
      },
    },
    mutationQueryClient
  );
}

export function useDeleteTag(options?: Readonly<MutationToastOptions>) {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    meta: mutationToastMeta(options),
    mutationFn: (id: string) => apiClient.delete(`/tags/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: tagKeys.lists() });
      invalidateTagWriteViewFamilies(queryClient);
    },
  });
}

export function useApplyTag(
  options?: Readonly<MutationToastOptions & TagMutationQueryClientOption>
) {
  const { mutationQueryClient, invalidationTargets } = useTagWriteQueryClients(
    options?.queryClient
  );
  const apiClient = useApiClient();

  return useMutation(
    {
      meta: mutationToastMeta(options),
      mutationFn: (input: ApplyTagInput) =>
        apiClient.post<{ applied: boolean }>("/entity-tags", input),
      onSuccess: () => {
        return invalidateTagWriteFamilies(invalidationTargets);
      },
    },
    mutationQueryClient
  );
}

export function useRemoveTag(
  options?: Readonly<MutationToastOptions & TagMutationQueryClientOption>
) {
  const { mutationQueryClient, invalidationTargets } = useTagWriteQueryClients(
    options?.queryClient
  );
  const apiClient = useApiClient();

  return useMutation(
    {
      meta: mutationToastMeta(options),
      mutationFn: (input: ApplyTagInput) => {
        const params = new URLSearchParams({
          tagId: input.tagId,
          entityType: input.entityType,
          entityId: input.entityId,
        });
        if (input.surface !== undefined) {
          params.set("surface", input.surface);
        }
        return apiClient.delete(`/entity-tags?${params.toString()}`);
      },
      onSuccess: () => {
        return invalidateTagWriteFamilies(invalidationTargets);
      },
    },
    mutationQueryClient
  );
}

export function useBatchApplyTag() {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: ({ tagId, entityType, entityIds }: BatchApplyTagInput) =>
      apiClient.post<{ appliedCount: number }>("/entity-tags/batch", {
        tagId,
        entityType,
        entityIds,
      }),
    onSuccess: () => {
      invalidateTagWriteViewFamilies(queryClient);
    },
  });
}

function useTagWriteQueryClients(injected?: QueryClient): {
  mutationQueryClient: QueryClient;
  invalidationTargets: readonly QueryClient[];
} {
  const ambientQueryClient = useContext(QueryClientContext);
  const mutationQueryClient = useQueryClient(injected);
  const invalidationTargets =
    ambientQueryClient && ambientQueryClient !== mutationQueryClient
      ? [ambientQueryClient, mutationQueryClient]
      : [mutationQueryClient];
  return { mutationQueryClient, invalidationTargets };
}

function invalidateTagLists(clients: readonly QueryClient[]): void {
  for (const client of clients) {
    client.invalidateQueries({ queryKey: tagKeys.lists() });
  }
}

async function invalidateTagWriteFamilies(
  clients: readonly QueryClient[]
): Promise<void> {
  await Promise.all(clients.map(refreshTagWriteViewFamilies));
}

export function tagsListQuery(apiClient: ApiClient | null) {
  return queryOptions({
    queryKey: tagKeys.list({}),
    queryFn: apiClient ? () => apiClient.get<Tag[]>("/tags") : skipToken,
  });
}
