"use client";

import type { ArtifactSubscriptionLevel } from "@repo/api/src/types/notification";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useApiClient } from "../../shared/api/use-api-client";
import { inboxQueryKeys } from "../lib/inbox-query-keys";

const SUBSCRIPTIONS_PATH = "/notifications/subscriptions";
const THREAD_SUBSCRIPTION_PATH = "/notifications/threads";

export function useArtifactSubscription(artifactId: string | null) {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: inboxQueryKeys.subscription(artifactId ?? ""),
    enabled: artifactId !== null,
    queryFn: () =>
      apiClient.get<{ level: ArtifactSubscriptionLevel | null }>(
        `${SUBSCRIPTIONS_PATH}/${artifactId}`
      ),
  });
}

export function useSetArtifactSubscription(artifactId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (level: ArtifactSubscriptionLevel) =>
      apiClient.put<unknown>(`${SUBSCRIPTIONS_PATH}/${artifactId}`, { level }),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: inboxQueryKeys.subscription(artifactId),
      }),
  });
}

export function useUnsubscribeThread() {
  const apiClient = useApiClient();
  return useMutation({
    mutationFn: (threadId: string) =>
      apiClient.delete<unknown>(
        `${THREAD_SUBSCRIPTION_PATH}/${threadId}/subscription`
      ),
  });
}
