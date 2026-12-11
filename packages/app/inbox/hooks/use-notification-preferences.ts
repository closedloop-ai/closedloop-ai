"use client";

import type { NotificationType } from "@repo/api/src/types/notification";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useApiClient } from "../../shared/api/use-api-client";
import { inboxQueryKeys } from "../lib/inbox-query-keys";

const PREFERENCES_PATH = "/notifications/preferences";

export type NotificationPreferenceEntry = {
  type: NotificationType;
  enabled: boolean;
};

export function useNotificationPreferences(projectId?: string) {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: inboxQueryKeys.preferences(projectId),
    queryFn: () =>
      apiClient.get<NotificationPreferenceEntry[]>(
        projectId
          ? `${PREFERENCES_PATH}?projectId=${encodeURIComponent(projectId)}`
          : PREFERENCES_PATH
      ),
  });
}

export function useSetNotificationPreference(projectId?: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { type: NotificationType; enabled: boolean }) =>
      apiClient.put<unknown>(PREFERENCES_PATH, { ...input, projectId }),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: inboxQueryKeys.preferences(projectId),
      }),
  });
}
