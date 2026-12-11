import { NotificationType } from "@repo/api/src/types/notification";
import type {
  MyArtifactsQuery,
  NotificationFilters,
} from "@repo/api/src/types/notification-api";

export const NOTIFICATIONS_PATH = "/notifications";
export const NOTIFICATIONS_UNREAD_COUNT_PATH = "/notifications/unread-count";
export const NOTIFICATIONS_STATE_PATH = "/notifications/state";
export const MY_ARTIFACTS_PATH = "/notifications/my-artifacts";

export function notificationListQueryString(
  filters: NotificationFilters,
  page: { cursor?: string; limit?: number } = {}
): string {
  return toQueryString({ ...withAllNotificationTypes(filters), ...page });
}

export function notificationUnreadCountQueryString(): string {
  return toQueryString(withAllNotificationTypes({}));
}

export function myArtifactsQueryString(
  filters: Omit<MyArtifactsQuery, "cursor" | "limit">,
  page: { cursor?: string; limit?: number } = {}
): string {
  const { status, ...rest } = filters;
  const params = new URLSearchParams();
  appendDefined(params, rest);
  appendDefined(params, page);
  for (const value of status ?? []) {
    params.append("status", value);
  }
  return withQuestionMark(params);
}

function toQueryString(values: Record<string, unknown>): string {
  const params = new URLSearchParams();
  appendDefined(params, values);
  return withQuestionMark(params);
}

function appendDefined(
  params: URLSearchParams,
  values: Record<string, unknown>
): void {
  for (const [key, value] of Object.entries(values)) {
    if (Array.isArray(value)) {
      for (const entry of value) {
        params.append(key, String(entry));
      }
    } else if (value !== undefined) {
      params.append(key, String(value));
    }
  }
}

function withQuestionMark(params: URLSearchParams): string {
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
}

export function withAllNotificationTypes(
  filters: NotificationFilters
): NotificationFilters {
  const chosen = [filters.type ?? []].flat();
  return {
    ...filters,
    type: chosen.length ? chosen : Object.values(NotificationType),
  };
}
