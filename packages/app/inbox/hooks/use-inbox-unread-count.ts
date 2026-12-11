"use client";

import { useQuery } from "@tanstack/react-query";
import { useApiClient } from "../../shared/api/use-api-client";
import { inboxQueryKeys } from "../lib/inbox-query-keys";
import {
  NOTIFICATIONS_UNREAD_COUNT_PATH,
  notificationUnreadCountQueryString,
} from "../lib/inbox-request-params";

export function useInboxUnreadCount(options: { enabled?: boolean } = {}) {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: inboxQueryKeys.unreadCount(),
    enabled: options.enabled,
    queryFn: () =>
      apiClient.get<{ count: number }>(
        `${NOTIFICATIONS_UNREAD_COUNT_PATH}${notificationUnreadCountQueryString()}`
      ),
    select: (data) => data.count,
  });
}
