"use client";

import type {
  NotificationFilters,
  NotificationPage,
  NotificationRow,
} from "@repo/api/src/types/notification-api";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useApiClient } from "../../shared/api/use-api-client";
import { inboxQueryKeys } from "../lib/inbox-query-keys";
import {
  NOTIFICATIONS_PATH,
  notificationListQueryString,
} from "../lib/inbox-request-params";

type NotificationPageResult = NotificationPage<NotificationRow>;

export function useInboxNotifications(
  filters: NotificationFilters,
  options: { enabled?: boolean } = {}
) {
  const apiClient = useApiClient();
  return useInfiniteQuery({
    queryKey: inboxQueryKeys.list(filters),
    enabled: options.enabled,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      apiClient.get<NotificationPageResult>(
        `${NOTIFICATIONS_PATH}${notificationListQueryString(filters, {
          cursor: pageParam,
        })}`
      ),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}
