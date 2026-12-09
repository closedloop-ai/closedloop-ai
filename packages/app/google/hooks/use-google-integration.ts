"use client";

import type {
  GoogleDisconnectResponse,
  GoogleIntegrationStatus,
  ImportGoogleDocsInput,
  ImportGoogleDocsResponse,
} from "@repo/api/src/types/google";
import { LONG_RUNNING_API_TIMEOUT_MS } from "@repo/api/src/types/long-running-api-timeout";
import {
  type UseMutationOptions,
  type UseQueryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useApiClient } from "../../shared/api/use-api-client";

export const googleKeys = {
  all: ["google"] as const,
  status: () => [...googleKeys.all, "status"] as const,
};

export function useGoogleIntegrationStatus(
  options?: Omit<
    UseQueryOptions<GoogleIntegrationStatus>,
    "queryKey" | "queryFn"
  >
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: googleKeys.status(),
    queryFn: () =>
      apiClient.get<GoogleIntegrationStatus>("/integrations/google"),
    ...options,
  });
}

const SUPPRESS_DEFAULT_ERROR_TOAST = {
  suppressDefaultErrorToast: true,
} as const;

export function useDisconnectGoogle(
  options?: UseMutationOptions<GoogleDisconnectResponse>
) {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    meta: SUPPRESS_DEFAULT_ERROR_TOAST,
    mutationFn: () =>
      apiClient.delete<GoogleDisconnectResponse>("/integrations/google"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: googleKeys.status() });
    },
    ...options,
  });
}

export function useImportGoogleDocs(
  options?: UseMutationOptions<
    ImportGoogleDocsResponse,
    Error,
    ImportGoogleDocsInput
  >
) {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: (input) =>
      apiClient.post<ImportGoogleDocsResponse>(
        "/integrations/google/import",
        input,
        { timeoutMs: LONG_RUNNING_API_TIMEOUT_MS }
      ),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["documents"] });
    },
    ...options,
  });
}
