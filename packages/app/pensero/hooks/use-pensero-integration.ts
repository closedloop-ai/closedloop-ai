"use client";

import {
  PENSERO_INTEGRATION_PATH,
  type PenseroCredentialInfoResponse,
  type RemovePenseroCredentialResponse,
  type SetPenseroCredentialRequest,
} from "@repo/api/src/types/pensero-integration";
import {
  type UseQueryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useApiClient } from "../../shared/api/use-api-client";

export const penseroIntegrationKeys = {
  all: ["pensero-integration"] as const,
  info: () => [...penseroIntegrationKeys.all, "info"] as const,
};

const SUPPRESS_DEFAULT_ERROR_TOAST = {
  suppressDefaultErrorToast: true,
} as const;

export function usePenseroIntegrationInfo(
  options?: Omit<
    UseQueryOptions<PenseroCredentialInfoResponse>,
    "queryKey" | "queryFn"
  >
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: penseroIntegrationKeys.info(),
    queryFn: () =>
      apiClient.get<PenseroCredentialInfoResponse>(PENSERO_INTEGRATION_PATH),
    ...options,
  });
}

export function useSetPenseroCredential() {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    meta: SUPPRESS_DEFAULT_ERROR_TOAST,
    mutationFn: (input: SetPenseroCredentialRequest) =>
      apiClient.put<PenseroCredentialInfoResponse>(
        PENSERO_INTEGRATION_PATH,
        input
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: penseroIntegrationKeys.all });
    },
  });
}

export function useRemovePenseroCredential() {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    meta: SUPPRESS_DEFAULT_ERROR_TOAST,
    mutationFn: () =>
      apiClient.delete<RemovePenseroCredentialResponse>(
        PENSERO_INTEGRATION_PATH
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: penseroIntegrationKeys.all });
    },
  });
}
