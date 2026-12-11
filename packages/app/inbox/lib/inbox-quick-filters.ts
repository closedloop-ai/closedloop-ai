import {
  type NotificationFilters,
  NotificationPreset,
} from "@repo/api/src/types/notification-api";

export const InboxQuickFilter = {
  DirectMentions: "direct-mentions",
  Bookmarked: "bookmarked",
  Archived: "archived",
} as const;
export type InboxQuickFilter =
  (typeof InboxQuickFilter)[keyof typeof InboxQuickFilter];

export const INBOX_QUICK_FILTERS: readonly InboxQuickFilter[] =
  Object.values(InboxQuickFilter);

export function isInboxQuickFilter(value: string): value is InboxQuickFilter {
  return INBOX_QUICK_FILTERS.some((filter) => filter === value);
}

export function quickFilterScope(
  selected: readonly string[]
): NotificationFilters {
  return {
    ...(selected.includes(InboxQuickFilter.DirectMentions)
      ? { preset: NotificationPreset.DirectMentions }
      : {}),
    ...(selected.includes(InboxQuickFilter.Bookmarked)
      ? { bookmarked: true }
      : {}),
    ...(selected.includes(InboxQuickFilter.Archived) ? { archived: true } : {}),
  };
}
