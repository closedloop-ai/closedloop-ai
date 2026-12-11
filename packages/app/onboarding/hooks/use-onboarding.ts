"use client";

import type { OnboardingStatus } from "@repo/api/src/types/onboarding";
import { onboardingStatusSchema } from "@repo/api/src/types/onboarding-schema";
import {
  type QueryClient,
  type UseQueryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { ZodError } from "zod";
import { useApiClient } from "../../shared/api/use-api-client";
import { useOptionalAuthSnapshot } from "../../shared/auth/use-auth-snapshot";
import { shouldRetryQuery } from "../../shared/query/query-client";

export const onboardingKeys = {
  all: ["onboarding"] as const,
  status: (orgId: string | null, userId: string | null) =>
    [...onboardingKeys.all, "status", orgId, userId] as const,
};

export function useOnboardingStatus(
  options?: Omit<UseQueryOptions<OnboardingStatus>, "queryKey" | "queryFn">
) {
  const apiClient = useApiClient();
  const { isLoaded, orgId, userId } = useOptionalAuthSnapshot();

  return useQuery({
    queryKey: onboardingKeys.status(orgId, userId),
    queryFn: async () =>
      onboardingStatusSchema.parse(await apiClient.get<unknown>("/onboarding")),
    retry: (failureCount, error) =>
      !(error instanceof ZodError) && shouldRetryQuery(failureCount, error),
    staleTime: 5 * 60 * 1000,
    ...options,
    enabled: isLoaded && userId !== null && (options?.enabled ?? true),
  });
}

export function useDismissChecklist() {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();
  const { orgId, userId } = useOptionalAuthSnapshot();

  return useMutation({
    mutationFn: async () =>
      readReturnedStatus(
        await apiClient.put<unknown>("/onboarding/dismiss-checklist", {})
      ),
    onMutate: () => ({ orgId, userId }),
    onSuccess: (data, _input, context) => {
      settleStatusCache(
        queryClient,
        onboardingKeys.status(context.orgId, context.userId),
        data
      );
    },
  });
}

function readReturnedStatus(body: unknown): OnboardingStatus | null {
  const parsed = onboardingStatusSchema.safeParse(body);
  return parsed.success ? parsed.data : null;
}

function settleStatusCache(
  queryClient: QueryClient,
  queryKey: ReturnType<typeof onboardingKeys.status>,
  status: OnboardingStatus | null
) {
  if (status !== null) {
    queryClient.setQueryData(queryKey, status);
    return;
  }
  queryClient.resetQueries({ queryKey });
}
