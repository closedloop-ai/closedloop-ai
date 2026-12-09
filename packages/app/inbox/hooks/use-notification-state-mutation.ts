"use client";

import type { NotificationBulkState } from "@repo/api/src/types/notification-api";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useApiClient } from "../../shared/api/use-api-client";
import { inboxQueryKeys } from "../lib/inbox-query-keys";
import { NOTIFICATIONS_STATE_PATH } from "../lib/inbox-request-params";

export function useNotificationStateMutation() {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: NotificationBulkState) =>
      apiClient.patch<unknown>(NOTIFICATIONS_STATE_PATH, body),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: inboxQueryKeys.lists() }),
        queryClient.invalidateQueries({
          queryKey: inboxQueryKeys.unreadCount(),
        }),
      ]),
  });
}
