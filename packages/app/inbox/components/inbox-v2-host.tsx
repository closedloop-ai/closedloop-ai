"use client";

import type { ArtifactType } from "@repo/api/src/types/artifact";
import { INBOX_DELETE_FLAG_KEY } from "@repo/api/src/types/inbox-delete-flag";
import {
  NotificationCategory,
  NotificationType,
} from "@repo/api/src/types/notification";
import type { NotificationRow } from "@repo/api/src/types/notification-api";
import { NotificationStateField } from "@repo/api/src/types/notification-api";
import { INBOX_ARTIFACT_TYPES } from "@repo/app/inbox/lib/inbox-artifact-types";
import { useNavigation } from "@repo/navigation/use-navigation";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { useMemo, useState } from "react";
import { useProjects } from "../../projects/hooks/use-projects";
import { ThreadSelectionBridge } from "../../shared/comments/thread-selection-bridge";
import { useFeatureFlagEnabled } from "../../shared/feature-flags/use-feature-flag-enabled";
import type { MentionUser } from "../../shared/lib/mentions";
import { NavReferrerSurface } from "../../shared/lib/nav-referrer";
import { getUserDisplayName } from "../../shared/lib/user-utils";
import {
  useCurrentUser,
  useOrganizationUsers,
} from "../../users/hooks/use-users";
import {
  useArtifactSubscription,
  useSetArtifactSubscription,
} from "../hooks/use-artifact-subscription";
import { useInboxFreshness } from "../hooks/use-inbox-freshness";
import { useInboxNotifications } from "../hooks/use-inbox-notifications";
import { useInboxSideThread } from "../hooks/use-inbox-side-thread";
import { useInboxUnreadCount } from "../hooks/use-inbox-unread-count";
import {
  useNotificationPreferences,
  useSetNotificationPreference,
} from "../hooks/use-notification-preferences";
import { useNotificationStateMutation } from "../hooks/use-notification-state-mutation";
import { usePendingNotificationDeletes } from "../hooks/use-pending-notification-deletes";
import { useResolveThread } from "../hooks/use-resolve-thread";
import { INBOX_COPY } from "../lib/inbox-copy";
import { knownIds, menuFilters, toggled } from "../lib/inbox-menu-filters";
import {
  type InboxQuickFilter,
  isInboxQuickFilter,
  quickFilterScope,
} from "../lib/inbox-quick-filters";
import { useInboxRememberedView } from "../lib/inbox-remembered-view";
import { withAllNotificationTypes } from "../lib/inbox-request-params";
import {
  type InboxPeople,
  type InboxRowViewModel,
  toInboxRowViewModel,
} from "../lib/inbox-row-view-model";
import type { FacetOption } from "../lib/my-artifacts-facets";
import { resolveSideTarget } from "../lib/resolve-side-target";
import { type ResolvedRow, withResolvedRows } from "../lib/with-resolved-rows";
import { wordLabel } from "../lib/word-label";
import { listStatus } from "./first-party/inbox-read-status";
import { InboxSideView } from "./first-party/inbox-side-view";
import { InboxV2Surface } from "./first-party/inbox-v2-surface";
import {
  type MyArtifactsFacet,
  MyArtifactsToolbar,
} from "./first-party/my-artifacts-toolbar";
import { NotificationPreferencesPanel } from "./first-party/notification-preferences-panel";
import { InboxArtifactCommentLinkScope } from "./inbox-artifact-comment-link-scope";

export type InboxArtifactTarget = {
  id: string;
  type: ArtifactType;
  title: string;
};

export type InboxV2HostProps = {
  renderArtifact: (target: InboxArtifactTarget) => React.ReactNode;
};

export function InboxV2Host({ renderArtifact }: InboxV2HostProps) {
  useInboxFreshness();
  const view = useInboxRememberedView();
  const { navigate } = useNavigation();
  const buildOrgPath = useOrgPath();
  const remembered = view.value;
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [selected, setSelected] = useState<InboxArtifactTarget | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );

  const [resolvedRows, setResolvedRows] = useState<
    ReadonlyMap<string, ResolvedRow>
  >(() => new Map());

  const clearSelection = () => {
    setResolvedRows(new Map());
    setSelected(null);
    setSelectedId(null);
    setExpandedIds(new Set());
  };
  const changeQuickFilters = (next: InboxQuickFilter[]) => {
    clearSelection();
    view.setQuickFilters(next);
  };
  const changePreferencesOpen = (open: boolean) => {
    clearSelection();
    setPreferencesOpen(open);
  };

  const projects = useProjects();
  const users = useOrganizationUsers();
  const shown = useMemo(
    () => ({
      ...remembered,
      from: knownIds(
        remembered.from,
        users.isError ? [] : users.data?.map((u) => u.id)
      ),
      projectId: knownIds(
        remembered.projectId,
        projects.isError ? [] : projects.data?.map((p) => p.id)
      ),
    }),
    [remembered, users.data, users.isError, projects.data, projects.isError]
  );
  const offeredSettled =
    (remembered.from.length === 0 || !users.isPending) &&
    (remembered.projectId.length === 0 || !projects.isPending);

  const filters = useMemo(
    () =>
      menuFilters(shown, {
        category: Object.values(NotificationCategory),
        type: Object.values(NotificationType),
        artifactType: INBOX_ARTIFACT_TYPES,
      }),
    [shown]
  );
  const effectiveFilters = useMemo(
    () => ({ ...filters, ...quickFilterScope(remembered.quickFilters) }),
    [filters, remembered.quickFilters]
  );
  const archivedView = effectiveFilters.archived === true;
  const list = useInboxNotifications(effectiveFilters, {
    enabled: !preferencesOpen && view.isReady && offeredSettled,
  });
  const stateMutation = useNotificationStateMutation();
  const unreadCount = useInboxUnreadCount();
  const resolveThread = useResolveThread();
  const preferences = useNotificationPreferences();
  const setPreference = useSetNotificationPreference();

  const notifications = useMemo(
    () => list.data?.pages.flatMap((page) => page.items) ?? [],
    [list.data]
  );
  const viewer = useCurrentUser();
  const people = useMemo<InboxPeople>(
    () => ({
      namesById: new Map(
        (users.data ?? []).map((u) => [u.id, getUserDisplayName(u)])
      ),
      viewerId: viewer.data?.id ?? null,
    }),
    [users.data, viewer.data?.id]
  );
  const listedRows = useMemo(
    () =>
      notifications.map((row) => toInboxRowViewModel(row, INBOX_COPY, people)),
    [notifications, people]
  );
  const deleteEnabled = useFeatureFlagEnabled(INBOX_DELETE_FLAG_KEY);
  const pendingDeletes = usePendingNotificationDeletes();
  const rows = useMemo(
    () =>
      withResolvedRows(listedRows, resolvedRows).filter(
        (row) => !pendingDeletes.pendingIds.has(row.id)
      ),
    [listedRows, resolvedRows, pendingDeletes.pendingIds]
  );
  const byId = useMemo(
    () =>
      new Map<string, NotificationRow>(
        notifications.map((row) => [row.id, row])
      ),
    [notifications]
  );
  const usersById = useMemo(
    () =>
      new Map<string, MentionUser>((users.data ?? []).map((u) => [u.id, u])),
    [users.data]
  );

  const setState = (
    row: InboxRowViewModel,
    field: NotificationStateField,
    value: boolean
  ) => stateMutation.mutate({ field, value, target: { ids: [row.id] } });

  const expandRow = (row: InboxRowViewModel) => {
    setExpandedIds(new Set([row.id]));
    setResolvedRows((current) => {
      const held = current.get(row.id);
      return held ? new Map([[row.id, held]]) : new Map();
    });
  };
  const collapseRow = (row: InboxRowViewModel) => {
    setResolvedRows((current) => {
      const next = new Map(current);
      next.delete(row.id);
      return next;
    });
    setExpandedIds((current) => {
      const next = new Set(current);
      next.delete(row.id);
      return next;
    });
  };

  const resolveRow = (row: InboxRowViewModel) => {
    expandRow(row);
    setResolvedRows((current) =>
      new Map(current).set(row.id, {
        row: { ...row, archived: true },
        index: rows.findIndex((candidate) => candidate.id === row.id),
      })
    );
    if (row.threadId) {
      resolveThread.mutate(row.threadId);
    }
    setState(row, NotificationStateField.Archived, true);
  };

  const deleteRow = (row: InboxRowViewModel) => {
    collapseRow(row);
    if (selectedId === row.id) {
      setSelectedId(null);
      setSelected(null);
    }
    pendingDeletes.request(row.id);
  };

  const selectRow = (row: InboxRowViewModel) => {
    expandRow(row);
    setSelectedId(row.id);
    setSelected(artifactTarget(byId.get(row.id)));
    if (row.projectRoute) {
      navigate(buildOrgPath(row.projectRoute));
    }
    if (row.unread) {
      setState(row, NotificationStateField.Read, true);
    }
  };

  const firstRowArtifact = byId.get(rows[0]?.id ?? "")?.artifact;
  const preview: InboxArtifactTarget | null =
    !preferencesOpen && firstRowArtifact
      ? {
          id: firstRowArtifact.id,
          type: firstRowArtifact.type,
          title: firstRowArtifact.title,
        }
      : null;
  const sideTarget = resolveSideTarget({ selectedId, selected, preview });
  const sideRowSource = previewedRow({
    rows,
    selectedId,
    previewing: !preferencesOpen && preview !== null,
  });
  const sideRow = sideRowSource
    ? { bookmarked: sideRowSource.bookmarked, archived: sideRowSource.archived }
    : null;
  const { contentTab } = useInboxSideThread({
    selected: selectedId !== null,
    threadId: sideRowSource?.threadId ?? null,
    artifactType: sideTarget?.type,
  });
  const subscription = useArtifactSubscription(sideTarget?.id ?? null);
  const setSubscription = useSetArtifactSubscription(sideTarget?.id ?? "");

  const followThread = (threadId: string) => {
    const row = rows.find((candidate) => candidate.threadId === threadId);
    if (row && row.id !== selectedId) {
      selectRow(row);
    }
  };

  const sideView = sideTarget ? (
    <InboxSideView
      artifactId={sideTarget.id}
      artifactType={sideTarget.type}
      backLabel={INBOX_COPY.tabs.inbox}
      contentTab={contentTab}
      copy={INBOX_COPY}
      notification={sideRow}
      onArchive={() =>
        sideRow && sideRowSource
          ? setState(
              sideRowSource,
              NotificationStateField.Archived,
              !sideRow.archived
            )
          : undefined
      }
      onBack={() => {
        setSelected(null);
        setSelectedId(null);
      }}
      onBookmark={() =>
        sideRow && sideRowSource
          ? setState(
              sideRowSource,
              NotificationStateField.Bookmarked,
              !sideRow.bookmarked
            )
          : undefined
      }
      onSetSubscription={(level) => setSubscription.mutate(level)}
      referrer={NavReferrerSurface.Inbox}
      slug={sideRowSource?.artifactSlug ?? null}
      subscriptionLevel={subscription.data?.level ?? null}
      title={sideTarget.title}
    >
      <ThreadSelectionBridge onThreadSelected={followThread}>
        <InboxArtifactCommentLinkScope
          artifactId={sideTarget.id}
          artifactType={sideTarget.type}
        >
          {renderArtifact(sideTarget)}
        </InboxArtifactCommentLinkScope>
      </ThreadSelectionBridge>
    </InboxSideView>
  ) : null;

  const storedPreferences = useMemo(
    () =>
      new Map(
        (preferences.data ?? []).map(
          (entry) => [entry.type, entry.enabled] as const
        )
      ),
    [preferences.data]
  );

  const clearMenuFilters = () =>
    view.apply({
      category: [],
      type: [],
      artifactType: [],
      from: [],
      projectId: [],
    });

  const projectOptions = (projects.data ?? []).map((p) => ({
    value: p.id,
    label: p.name,
  }));
  const toolbar = preferencesOpen ? null : (
    <MyArtifactsToolbar
      clearAllLabel={INBOX_COPY.filters.clearAll}
      facets={notificationFacets({
        remembered: shown,
        view,
        projects: projectOptions,
        people: (users.data ?? []).map((u) => ({
          value: u.id,
          label: getUserDisplayName(u),
        })),
      })}
      onClearAll={clearMenuFilters}
    />
  );

  return (
    <InboxV2Surface
      copy={INBOX_COPY}
      detailOpen={selectedId !== null}
      inbox={{
        status: listStatus(list),
        rows,
        copy: INBOX_COPY,
        filtered: Object.keys(filters).length > 0,
        selectedId,
        expandedIds,
        usersById,
        onCollapseRow: collapseRow,
        hasMore: list.hasNextPage,
        fetchingMore: list.isFetchingNextPage,
        onFetchMore: () => list.fetchNextPage(),
        onClearFilters: clearMenuFilters,
        onSelect: selectRow,
        onArchive: (row) =>
          setState(row, NotificationStateField.Archived, !row.archived),
        onMarkUnread: (row) =>
          setState(row, NotificationStateField.Read, false),
        onBookmark: (row) =>
          setState(row, NotificationStateField.Bookmarked, !row.bookmarked),
        onDelete: deleteEnabled ? deleteRow : undefined,
        onResolve: resolveRow,
      }}
      markAllAsRead={{
        disabled: markAllAsReadDisabled(
          unreadCount.data,
          listedRows,
          archivedView
        ),
        onMarkAllAsRead: () =>
          stateMutation.mutate({
            field: NotificationStateField.Read,
            value: true,
            target: {
              all: true,
              filters: withAllNotificationTypes(
                archivedView ? { archived: true } : {}
              ),
            },
          }),
      }}
      onPreferencesOpenChange={changePreferencesOpen}
      onQuickFiltersChange={changeQuickFilters}
      preferences={
        INBOX_COPY.preferences.title
          ? {
              label: INBOX_COPY.preferences.title,
              panel: (
                <NotificationPreferencesPanel
                  copy={INBOX_COPY}
                  onChange={(type, enabled) =>
                    setPreference.mutate({ type, enabled })
                  }
                  stored={storedPreferences}
                />
              ),
            }
          : null
      }
      preferencesOpen={preferencesOpen}
      quickFilters={remembered.quickFilters.filter(isInboxQuickFilter)}
      sideView={sideView}
      toolbar={toolbar}
    />
  );
}

function notificationFacets(input: {
  remembered: ReturnType<typeof useInboxRememberedView>["value"];
  view: ReturnType<typeof useInboxRememberedView>;
  projects: FacetOption[];
  people: FacetOption[];
}): MyArtifactsFacet[] {
  const { remembered, view } = input;
  const copy = INBOX_COPY.filters;
  const facet = (
    id: string,
    label: string,
    options: FacetOption[],
    chosen: readonly string[],
    set: (next: string[]) => void
  ): MyArtifactsFacet => ({
    id,
    label,
    options,
    selectedValues: chosen,
    onToggle: (value) => set(toggled(chosen, value)),
  });
  return [
    facet(
      "category",
      copy.category,
      Object.values(NotificationCategory).map((v) => ({
        value: v,
        label: wordLabel(v),
      })),
      remembered.category,
      view.setCategory
    ),
    facet(
      "type",
      copy.type,
      Object.values(NotificationType).map((v) => ({
        value: v,
        label: INBOX_COPY.reasons[v],
      })),
      remembered.type,
      view.setType
    ),
    facet("from", copy.from, input.people, remembered.from, view.setFrom),
    facet(
      "project",
      copy.project,
      input.projects,
      remembered.projectId,
      view.setProjectId
    ),
    facet(
      "artifactType",
      copy.artifactType,
      INBOX_ARTIFACT_TYPES.map((v) => ({
        value: v,
        label: wordLabel(v),
      })),
      remembered.artifactType,
      view.setArtifactType
    ),
  ];
}

function previewedRow({
  rows,
  selectedId,
  previewing,
}: {
  rows: readonly InboxRowViewModel[];
  selectedId: string | null;
  previewing: boolean;
}): InboxRowViewModel | undefined {
  if (selectedId) {
    return rows.find((row) => row.id === selectedId);
  }
  return previewing ? rows[0] : undefined;
}

function markAllAsReadDisabled(
  unreadCount: number | undefined,
  rows: readonly InboxRowViewModel[],
  archivedView: boolean
): boolean {
  const listedUnread = rows.some(
    (row) => row.unread && row.archived === archivedView
  );
  return archivedView ? !listedUnread : unreadCount === 0 && !listedUnread;
}

function artifactTarget(
  source: NotificationRow | undefined
): InboxArtifactTarget | null {
  return source?.artifact
    ? {
        id: source.artifact.id,
        type: source.artifact.type,
        title: source.artifact.title,
      }
    : null;
}
