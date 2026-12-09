"use client";

import { Badge } from "@repo/design-system/components/ui/badge";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@repo/design-system/components/ui/tabs";
import { cn } from "@repo/design-system/lib/utils";
import { DocumentsEmptyState } from "../../../documents/components/table/documents-empty-state";
import { PageChrome } from "../../../shell/v2/components/web-master-preview/components/page-chrome";
import { InboxEmpty } from "../web-master-preview/inbox-v2-preview";
import { InboxView } from "../web-master-preview/inbox-v2-threads";
import {
  ownedArtifacts as defaultOwnedArtifacts,
  type InboxNotification,
  inboxNotifications,
  inboxNotificationsPersonalState,
  type OwnedArtifact,
} from "./inbox-notifications-fixtures";
import { inboxLabels } from "./inbox-notifications-labels";
import { InboxNotificationList } from "./inbox-notifications-list";
import {
  EMPTY_INBOX_FILTERS,
  type InboxFilters,
  isFilterActive,
  type MyArtifactsFilters,
} from "./inbox-notifications-model";
import { InboxNotificationsToolbar } from "./inbox-notifications-toolbar";
import { InboxSideView } from "./inbox-side-view";
import { MyArtifactsTable } from "./my-artifacts-table";
import {
  type InboxNotificationsState,
  useInboxNotificationsState,
} from "./use-inbox-notifications-state";

export const InboxTab = {
  Inbox: "inbox",
  MyArtifacts: "my-artifacts",
} as const;
export type InboxTab = (typeof InboxTab)[keyof typeof InboxTab];

export type InboxV2NotificationsProps = {
  initialTab?: InboxTab;
  initialFilters?: InboxFilters;
  initialMyArtifactsFilters?: MyArtifactsFilters;
  initialSelectedId?: string | null;
  notifications?: readonly InboxNotification[];
  ownedArtifacts?: readonly OwnedArtifact[];
};

export function InboxV2Notifications({
  initialFilters,
  initialMyArtifactsFilters,
  initialSelectedId = null,
  initialTab = InboxTab.Inbox,
  notifications = inboxNotifications,
  ownedArtifacts = defaultOwnedArtifacts,
}: InboxV2NotificationsProps) {
  const state = useInboxNotificationsState({
    initialFilters,
    initialPersonalState: inboxNotificationsPersonalState,
    initialSelectedId,
    ownedArtifacts,
    seed: notifications,
  });
  return (
    <PageChrome
      breadcrumbs={[{ label: inboxLabels.inboxTab, isCurrent: true }]}
    >
      <Tabs
        className="flex min-h-0 flex-1 flex-col gap-0"
        defaultValue={initialTab}
      >
        <div className="shrink-0 border-b px-3 py-1.5">
          <TabsList>
            <TabsTrigger value={InboxTab.Inbox}>
              {inboxLabels.inboxTab}
              {state.badgeCount ? (
                <Badge className="tabular-nums" variant="error">
                  {state.badgeCount}
                </Badge>
              ) : null}
            </TabsTrigger>
            <TabsTrigger value={InboxTab.MyArtifacts}>
              {inboxLabels.myArtifactsTab}
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent
          className="mt-0 flex min-h-0 flex-1 flex-col"
          value={InboxTab.Inbox}
        >
          <InboxNotificationsToolbar
            filters={state.filters}
            onChange={state.setFilters}
          />
          <InboxPanes state={state} />
        </TabsContent>
        <TabsContent
          className="mt-0 flex min-h-0 flex-1 flex-col"
          value={InboxTab.MyArtifacts}
        >
          <MyArtifactsTable
            artifacts={ownedArtifacts}
            initialFilters={initialMyArtifactsFilters}
          />
        </TabsContent>
      </Tabs>
    </PageChrome>
  );
}

function InboxPanes({ state }: { state: InboxNotificationsState }) {
  const preview = state.selected ?? state.visible[0] ?? null;
  return (
    <div className="flex min-h-0 flex-1">
      <section
        aria-label={inboxLabels.inboxTab}
        className={cn(
          "min-h-0 w-full shrink-0 overflow-auto border-r lg:w-[430px]",
          state.selected && "hidden lg:block"
        )}
      >
        {state.visible.length ? (
          <InboxNotificationList notifications={state.visible} state={state} />
        ) : (
          <InboxListEmpty state={state} />
        )}
      </section>
      <section
        className={cn(
          "min-h-0 min-w-0 flex-1 overflow-hidden",
          !state.selected && "hidden lg:block"
        )}
      >
        {preview ? (
          <InboxSideView notification={preview} state={state} />
        ) : null}
      </section>
    </div>
  );
}

function InboxListEmpty({ state }: { state: InboxNotificationsState }) {
  if (isFilterActive(state.filters)) {
    return (
      <DocumentsEmptyState
        hasAnyItems
        isFilterActive
        onClearFilters={() => state.setFilters(EMPTY_INBOX_FILTERS)}
      />
    );
  }
  return <InboxEmpty view={InboxView.Attention} />;
}
