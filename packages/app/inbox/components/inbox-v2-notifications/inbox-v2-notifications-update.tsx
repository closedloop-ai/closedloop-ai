"use client";

import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@repo/design-system/components/ui/tabs";
import { MailIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { DocumentsEmptyState } from "../../../documents/components/table/documents-empty-state";
import { PageChrome } from "../../../shell/v2/components/web-master-preview/components/page-chrome";
import { InboxEmpty } from "../web-master-preview/inbox-v2-preview";
import { InboxView } from "../web-master-preview/inbox-v2-threads";
import { InboxNotificationRow } from "./inbox-notification-row";
import {
  ownedArtifacts as defaultOwnedArtifacts,
  inboxNotifications,
  inboxNotificationsPersonalState,
} from "./inbox-notifications-fixtures";
import { inboxLabels } from "./inbox-notifications-labels";
import {
  EMPTY_INBOX_FILTERS,
  type InboxFilters,
  InboxPreset,
  InboxScope,
  isFacetFilterActive,
  withInboxScope,
} from "./inbox-notifications-model";
import { inboxFilterSlots } from "./inbox-notifications-toolbar";
import { InboxSideView } from "./inbox-side-view";
import { InboxUpdateLoading } from "./inbox-update-loading";
import type { InboxV2NotificationsProps } from "./inbox-v2-notifications";
import {
  type InboxNotificationsState,
  useInboxNotificationsState,
} from "./use-inbox-notifications-state";

export const InboxUpdateTab = {
  All: "all",
  DirectMentions: "direct-mentions",
  Bookmarked: "bookmarked",
  Archived: "archived",
} as const;
export type InboxUpdateTab =
  (typeof InboxUpdateTab)[keyof typeof InboxUpdateTab];

const notificationTabs: readonly {
  tab: InboxUpdateTab;
  label: string;
  scope: InboxScope;
  preset: InboxPreset | null;
}[] = [
  {
    tab: InboxUpdateTab.All,
    label: inboxLabels.all,
    scope: InboxScope.Inbox,
    preset: null,
  },
  {
    tab: InboxUpdateTab.DirectMentions,
    label: inboxLabels.mentioned,
    scope: InboxScope.Inbox,
    preset: InboxPreset.DirectMentions,
  },
  {
    tab: InboxUpdateTab.Bookmarked,
    label: inboxLabels.bookmarked,
    scope: InboxScope.Bookmarked,
    preset: null,
  },
  {
    tab: InboxUpdateTab.Archived,
    label: inboxLabels.archived,
    scope: InboxScope.Archived,
    preset: null,
  },
];

const emptyViewByScope: Record<InboxScope, InboxView> = {
  [InboxScope.Inbox]: InboxView.Attention,
  [InboxScope.Bookmarked]: InboxView.Bookmarks,
  [InboxScope.Archived]: InboxView.Archive,
};

export type InboxV2NotificationsUpdateProps = Omit<
  InboxV2NotificationsProps,
  "initialTab" | "initialMyArtifactsFilters"
> & {
  initialTab?: InboxUpdateTab;
  onBadgeCountChange?: (count: number) => void;
  loading?: boolean;
};

export function InboxV2NotificationsUpdate({
  initialFilters = EMPTY_INBOX_FILTERS,
  initialSelectedId = null,
  initialTab = InboxUpdateTab.All,
  loading = false,
  notifications = inboxNotifications,
  onBadgeCountChange,
  ownedArtifacts = defaultOwnedArtifacts,
}: InboxV2NotificationsUpdateProps) {
  const state = useInboxNotificationsState({
    initialFilters: withNotificationTab(initialFilters, initialTab),
    initialPersonalState: inboxNotificationsPersonalState,
    initialSelectedId,
    ownedArtifacts,
    seed: notifications,
  });
  const [tab, setTab] = useState<InboxUpdateTab>(initialTab);
  const [selectFirstOnTab, setSelectFirstOnTab] = useState(
    initialSelectedId === null
  );
  useEffect(() => {
    onBadgeCountChange?.(state.badgeCount);
  }, [onBadgeCountChange, state.badgeCount]);
  const firstVisibleId = state.visible[0]?.id ?? null;
  const { select } = state;
  useEffect(() => {
    if (!selectFirstOnTab) {
      return;
    }
    setSelectFirstOnTab(false);
    if (firstVisibleId) {
      select(firstVisibleId);
    }
  }, [firstVisibleId, select, selectFirstOnTab]);
  const filterSlots = inboxFilterSlots({
    filters: state.filters,
    onChange: state.setFilters,
  });
  return (
    <PageChrome
      breadcrumbs={[{ label: inboxLabels.inboxTab, isCurrent: true }]}
    >
      <Tabs
        className="flex min-h-0 flex-1 flex-col gap-0"
        onValueChange={(value) => {
          const next = Object.values(InboxUpdateTab).find(
            (candidate) => candidate === value
          );
          if (!next) {
            return;
          }
          setTab(next);
          state.clearSelection();
          state.setFilters((current) => withNotificationTab(current, next));
          setSelectFirstOnTab(true);
        }}
        value={tab}
      >
        <div className="shrink-0 border-b">
          <div className="flex min-h-11 items-center gap-1.5 px-3 py-1.5">
            <TabsList>
              {notificationTabs.map(({ tab: value, label }) => (
                <TabsTrigger key={value} value={value}>
                  {label}
                </TabsTrigger>
              ))}
            </TabsList>
            {filterSlots.filterPopover}
          </div>
          {filterSlots.activeFilters}
        </div>
        {notificationTabs.map(({ tab: value, scope }) => (
          <TabsContent
            className="mt-0 flex min-h-0 flex-1 flex-col"
            key={value}
            value={value}
          >
            {loading ? (
              <InboxUpdateLoading />
            ) : (
              <InboxUpdatePanes scope={scope} state={state} tab={value} />
            )}
          </TabsContent>
        ))}
      </Tabs>
    </PageChrome>
  );
}

function InboxUpdatePanes({
  scope,
  state,
  tab,
}: {
  scope: InboxScope;
  state: InboxNotificationsState;
  tab: InboxUpdateTab;
}) {
  const selected =
    state.visible.find(
      (notification) => notification.id === state.selected?.id
    ) ?? null;
  return (
    <div className="flex min-h-0 flex-1">
      <section
        aria-label={inboxLabels.inboxTab}
        className="min-h-0 w-full shrink-0 overflow-auto border-r lg:w-[560px]"
      >
        {state.visible.length ? (
          <ol className="py-1.5">
            {state.visible.map((notification) => (
              <li key={notification.id}>
                <InboxNotificationRow
                  notification={notification}
                  state={state}
                />
              </li>
            ))}
          </ol>
        ) : (
          <InboxUpdateEmpty scope={scope} state={state} tab={tab} />
        )}
      </section>
      <section className="hidden min-h-0 min-w-0 flex-1 overflow-hidden lg:block">
        {selected ? (
          <InboxSideView notification={selected} state={state} />
        ) : null}
        {!selected && state.visible.length ? <InboxNoSelection /> : null}
      </section>
    </div>
  );
}

function InboxNoSelection() {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <EmptyState
        description={inboxLabels.noSelectionDescription}
        icon={MailIcon}
        title={inboxLabels.noSelectionTitle}
        titleAs="h2"
      />
    </div>
  );
}

function InboxUpdateEmpty({
  scope,
  state,
  tab,
}: {
  scope: InboxScope;
  state: InboxNotificationsState;
  tab: InboxUpdateTab;
}) {
  if (isFacetFilterActive(state.filters)) {
    return (
      <DocumentsEmptyState
        hasAnyItems
        isFilterActive
        onClearFilters={() =>
          state.setFilters(withNotificationTab(EMPTY_INBOX_FILTERS, tab))
        }
      />
    );
  }
  return <InboxEmpty view={emptyViewByScope[scope]} />;
}

function withNotificationTab(
  filters: InboxFilters,
  tab: InboxUpdateTab
): InboxFilters {
  const entry =
    notificationTabs.find((candidate) => candidate.tab === tab) ??
    notificationTabs[0];
  return withInboxScope(
    { ...filters, presets: entry.preset ? [entry.preset] : [] },
    entry.scope
  );
}
