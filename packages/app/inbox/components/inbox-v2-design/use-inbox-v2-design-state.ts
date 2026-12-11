"use client";

import { useMemo, useState } from "react";
import type { ThreadMessage } from "../web-master-preview/inbox-v2-threads";
import type { InboxNotification } from "./inbox-v2-design-fixtures";
import type { NotificationRowHandlers } from "./inbox-v2-design-list";
import {
  countBadge,
  countPriority,
  type InboxDesignView,
  type InboxGrouping,
  type InboxPersonalState,
  type InboxQuickFilter,
  selectViewNotifications,
} from "./inbox-v2-design-model";

const CURRENT_USER: Omit<ThreadMessage, "body" | "time"> = {
  author: "Ottilie Eastwick",
  initials: "AE",
};

export function useInboxV2DesignState({
  initialGrouping,
  initialPersonalState,
  initialView,
  seed,
}: {
  initialGrouping: InboxGrouping;
  initialPersonalState: InboxPersonalState;
  initialView: InboxDesignView;
  seed: readonly InboxNotification[];
}) {
  const [notifications, setNotifications] = useState(() => [...seed]);
  const [archivedIds, setArchivedIds] = useState<string[]>(() => [
    ...initialPersonalState.archivedIds,
  ]);
  const [bookmarkedIds, setBookmarkedIds] = useState<string[]>(() => [
    ...initialPersonalState.bookmarkedIds,
  ]);
  const [quickFilters, setQuickFilters] = useState<InboxQuickFilter[]>([]);
  const [grouping, setGrouping] = useState(initialGrouping);
  const [view, setView] = useState(initialView);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const patch = (
    id: string,
    update: (
      thread: InboxNotification["thread"]
    ) => Partial<InboxNotification["thread"]>
  ) =>
    setNotifications((items) =>
      items.map((item) =>
        item.id === id
          ? { ...item, thread: { ...item.thread, ...update(item.thread) } }
          : item
      )
    );
  const toggle = (ids: string[], id: string) =>
    ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id];

  const handlers: NotificationRowHandlers = {
    isArchived: (id) => archivedIds.includes(id),
    isBookmarked: (id) => bookmarkedIds.includes(id),
    onArchive: (id) => setArchivedIds((ids) => toggle(ids, id)),
    onBookmark: (id) => setBookmarkedIds((ids) => toggle(ids, id)),
    onRead: (id) => patch(id, (thread) => ({ unread: !thread.unread })),
    onReply: (id, body) =>
      patch(id, (thread) => ({
        replies: [...thread.replies, { ...CURRENT_USER, body, time: "now" }],
        unread: false,
      })),
    onResolve: (id) =>
      patch(id, (thread) => ({ resolved: !thread.resolved, unread: false })),
    onSelect: (id) => {
      patch(id, () => ({ unread: false }));
      setSelectedId(id);
    },
  };

  const visible = useMemo(
    () =>
      selectViewNotifications(
        notifications,
        view,
        { archivedIds, bookmarkedIds },
        quickFilters
      ),
    [archivedIds, bookmarkedIds, notifications, quickFilters, view]
  );

  const visibleIds = visible.map((item) => item.id);
  return {
    archiveAll: () =>
      setArchivedIds((ids) => [...new Set([...ids, ...visibleIds])]),
    badgeCount: countBadge(notifications, archivedIds),
    clearSelection: () => setSelectedId(null),
    grouping,
    handlers,
    priorityCount: countPriority(notifications, archivedIds),
    markAllRead: () =>
      setNotifications((items) =>
        items.map((item) =>
          visibleIds.includes(item.id)
            ? { ...item, thread: { ...item.thread, unread: false } }
            : item
        )
      ),
    quickFilters,
    selected: visible.find((item) => item.id === selectedId) ?? null,
    setGrouping,
    setView: (next: InboxDesignView) => {
      setView(next);
      setSelectedId(null);
    },
    toggleQuickFilter: (filter: InboxQuickFilter) =>
      setQuickFilters((filters) =>
        filters.includes(filter)
          ? filters.filter((value) => value !== filter)
          : [...filters, filter]
      ),
    view,
    visible,
  };
}
