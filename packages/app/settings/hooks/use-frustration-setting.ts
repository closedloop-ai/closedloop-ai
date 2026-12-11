"use client";

import type { SessionFrustrationSettingResponse } from "@repo/api/src/types/settings";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { insightsKeys } from "../../insights/hooks/use-insights";
import { useApiClient } from "../../shared/api/use-api-client";
import { currentQueryCacheScope } from "../../shared/query/query-client";

export const frustrationSettingKeys = {
  all: ["session-frustration-setting"] as const,
};

export function useFrustrationSetting() {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: frustrationSettingKeys.all,
    queryFn: () =>
      apiClient.get<SessionFrustrationSettingResponse>("/settings/frustration"),
    staleTime: 5 * 60 * 1000,
  });
}

export function useSetFrustrationSetting() {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    meta: { suppressDefaultErrorToast: true },
    mutationFn: (calculateSessionFrustration: boolean) =>
      apiClient.put<SessionFrustrationSettingResponse>(
        "/settings/frustration",
        { calculateSessionFrustration }
      ),
    onMutate: () => currentQueryCacheScope(queryClient),
    onSuccess: (data, _variables, scopeAtCall) => {
      if (currentQueryCacheScope(queryClient) !== scopeAtCall) {
        return;
      }
      queryClient.setQueryData(frustrationSettingKeys.all, data);
      queryClient.invalidateQueries({ queryKey: insightsKeys.all });
    },
  });
}
