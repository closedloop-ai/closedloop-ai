"use client";

import type {
  ApiKey,
  CreateApiKeyInput,
  CreateApiKeyResponse,
} from "@repo/api/src/types/api-key";
import {
  type UseMutationOptions,
  type UseQueryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useApiClient } from "../../shared/api/use-api-client";

export const platformApiKeys = {
  all: ["platform-api-keys"] as const,
  lists: () => [...platformApiKeys.all, "list"] as const,
};

export function usePlatformApiKeys(
  options?: Omit<UseQueryOptions<ApiKey[]>, "queryKey" | "queryFn">
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: platformApiKeys.lists(),
    queryFn: () => apiClient.get<ApiKey[]>("/api-keys"),
    ...options,
  });
}

const SUPPRESS_DEFAULT_ERROR_TOAST = {
  suppressDefaultErrorToast: true,
} as const;

export function useCreatePlatformApiKey(
  options?: Pick<
    UseMutationOptions<CreateApiKeyResponse, Error, CreateApiKeyInput>,
    "onError"
  >
) {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    meta: SUPPRESS_DEFAULT_ERROR_TOAST,
    mutationFn: (input: CreateApiKeyInput) =>
      apiClient.post<CreateApiKeyResponse>("/api-keys", input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: platformApiKeys.lists() });
    },
    ...options,
  });
}

export function useRevokePlatformApiKey(
  options?: Pick<
    UseMutationOptions<{ deleted: true }, Error, string>,
    "onError"
  >
) {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    meta: SUPPRESS_DEFAULT_ERROR_TOAST,
    mutationFn: (id: string) =>
      apiClient.delete<{ deleted: true }>(`/api-keys/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: platformApiKeys.lists() });
    },
    ...options,
  });
}
