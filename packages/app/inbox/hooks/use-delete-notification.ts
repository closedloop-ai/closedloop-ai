"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useApiClient } from "../../shared/api/use-api-client";
import { inboxQueryKeys } from "../lib/inbox-query-keys";
import { NOTIFICATIONS_PATH } from "../lib/inbox-request-params";

export function useDeleteNotification(options?: {
  onSettled?: (id: string) => void;
}) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiClient.delete<unknown>(`${NOTIFICATIONS_PATH}/${id}`),
    onSettled: (_data, _error, id) => options?.onSettled?.(id),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: inboxQueryKeys.lists() }),
        queryClient.invalidateQueries({
          queryKey: inboxQueryKeys.unreadCount(),
        }),
      ]),
  });
}
