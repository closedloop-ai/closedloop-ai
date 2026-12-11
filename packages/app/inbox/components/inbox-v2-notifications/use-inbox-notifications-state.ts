"use client";

import { useMemo, useState } from "react";
import { toggleListValue } from "../../../shared/lib/toggle-list-value";
import type {
  Thread,
  ThreadMessage,
} from "../web-master-preview/inbox-v2-threads";
import {
  INBOX_NOTIFICATIONS_NOW,
  INBOX_VIEWER,
  type InboxNotification,
  inboxNotificationsMentionsOnlyArtifactIds,
  type OwnedArtifact,
  personIdByName,
} from "./inbox-notifications-fixtures";
import {
  countInboxBadge,
  EMPTY_INBOX_FILTERS,
  type InboxFilters,
  type InboxPersonalState,
  selectInboxNotifications,
} from "./inbox-notifications-model";

const CURRENT_USER: Omit<ThreadMessage, "body" | "time"> = {
  author: INBOX_VIEWER.name,
  initials: INBOX_VIEWER.initials,
};

export function useInboxNotificationsState({
  initialFilters = EMPTY_INBOX_FILTERS,
  initialPersonalState,
  initialSelectedId = null,
  ownedArtifacts,
  seed,
}: {
  initialFilters?: InboxFilters;
  initialPersonalState: InboxPersonalState;
  initialSelectedId?: string | null;
  ownedArtifacts: readonly OwnedArtifact[];
  seed: readonly InboxNotification[];
}) {
  const [notifications, setNotifications] = useState(() =>
    seed.map((notification) =>
      notification.id === initialSelectedId
        ? { ...notification, thread: { ...notification.thread, unread: false } }
        : notification
    )
  );
  const [archivedIds, setArchivedIds] = useState<readonly string[]>(
    initialPersonalState.archivedIds
  );
  const [bookmarkedIds, setBookmarkedIds] = useState<readonly string[]>(
    initialPersonalState.bookmarkedIds
  );
  const [filters, setFilters] = useState(initialFilters);
  const [selectedId, setSelectedId] = useState(initialSelectedId);
  const [mentionsOnlyArtifactIds, setMentionsOnlyArtifactIds] = useState<
    readonly string[]
  >(inboxNotificationsMentionsOnlyArtifactIds);
  const [unsubscribedThreadIds, setUnsubscribedThreadIds] = useState<
    readonly string[]
  >([]);

  const visible = useMemo(
    () =>
      selectInboxNotifications(notifications, filters, {
        archivedIds,
        bookmarkedIds,
        ownedArtifactIds: ownedArtifacts.map((artifact) => artifact.id),
        personIdByName,
      }),
    [archivedIds, bookmarkedIds, filters, notifications, ownedArtifacts]
  );
  const selected =
    notifications.find((notification) => notification.id === selectedId) ??
    null;

  function patchThread(id: string, patch: (thread: Thread) => Partial<Thread>) {
    setNotifications((current) =>
      current.map((notification) =>
        notification.id === id
          ? {
              ...notification,
              thread: { ...notification.thread, ...patch(notification.thread) },
            }
          : notification
      )
    );
  }

  function readThrough(id: string, { keepUnread = false } = {}) {
    setNotifications((current) =>
      current.map((notification) =>
        notification.id !== id || (keepUnread && notification.thread.unread)
          ? notification
          : {
              ...notification,
              lastReadAt: INBOX_NOTIFICATIONS_NOW.toISOString(),
              thread: { ...notification.thread, unread: false },
            }
      )
    );
  }

  return {
    archivedIds,
    badgeCount: countInboxBadge(notifications, archivedIds),
    bookmarkedIds,
    filters,
    selected,
    setFilters,
    visible,
    mentionsOnlyArtifactIds,
    unsubscribedThreadIds,
    select(id: string) {
      if (selectedId && selectedId !== id) {
        readThrough(selectedId, { keepUnread: true });
      }
      setSelectedId(id);
      patchThread(id, () => ({ unread: false }));
    },
    clearSelection() {
      if (selectedId) {
        readThrough(selectedId, { keepUnread: true });
      }
      setSelectedId(null);
    },
    toggleRead(id: string) {
      const unread = notifications.find(
        (notification) => notification.id === id
      )?.thread.unread;
      if (unread) {
        readThrough(id);
        return;
      }
      patchThread(id, () => ({ unread: true }));
    },
    reply(id: string, body: string) {
      patchThread(id, (thread) => ({
        replies: [...thread.replies, { ...CURRENT_USER, body, time: "now" }],
      }));
      readThrough(id);
    },
    toggleResolved(id: string) {
      const resolving = !notifications.find(
        (notification) => notification.id === id
      )?.thread.resolved;
      patchThread(id, (thread) => ({ resolved: !thread.resolved }));
      if (resolving) {
        readThrough(id);
      }
    },
    toggleArchived(id: string) {
      setArchivedIds((current) => toggleListValue(current, id));
    },
    toggleBookmarked(id: string) {
      setBookmarkedIds((current) => toggleListValue(current, id));
    },
    toggleMentionsOnly(artifactId: string) {
      setMentionsOnlyArtifactIds((current) =>
        toggleListValue(current, artifactId)
      );
    },
    unsubscribeThread(threadId: string) {
      setUnsubscribedThreadIds((current) =>
        current.includes(threadId) ? current : [...current, threadId]
      );
    },
  };
}

export type InboxNotificationsState = ReturnType<
  typeof useInboxNotificationsState
>;
