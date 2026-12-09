"use client";

import { Badge } from "@repo/design-system/components/ui/badge";
import { Button } from "@repo/design-system/components/ui/button";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@repo/design-system/components/ui/toggle-group";
import { cn } from "@repo/design-system/lib/utils";
import {
  ActivityIcon,
  ArchiveIcon,
  BookmarkIcon,
  CheckCheckIcon,
  InboxIcon,
  ZapIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { PageChrome } from "../../../shell/v2/components/web-master-preview/components/page-chrome";
import {
  AnchoredPreview,
  InboxEmpty,
} from "../web-master-preview/inbox-v2-preview";
import { InboxView } from "../web-master-preview/inbox-v2-threads";
import {
  type InboxActivityItem,
  type InboxNotification,
  inboxDesignActivity,
  inboxDesignNotifications,
  inboxDesignPersonalState,
} from "./inbox-v2-design-fixtures";
import { ActivityFeed, NotificationList } from "./inbox-v2-design-list";
import {
  InboxDesignView,
  InboxFeedLayout,
  InboxGrouping,
  InboxPriorityTreatment,
  InboxQuickFilter,
} from "./inbox-v2-design-model";
import { useInboxV2DesignState } from "./use-inbox-v2-design-state";

export type InboxV2DesignProps = {
  feeds?: InboxFeedLayout;
  grouping?: InboxGrouping;
  priority?: InboxPriorityTreatment;
  initialView?: InboxDesignView;
  notifications?: readonly InboxNotification[];
  activity?: readonly InboxActivityItem[];
};

export function InboxV2Design({
  activity = inboxDesignActivity,
  feeds = InboxFeedLayout.Tabs,
  grouping: initialGrouping = InboxGrouping.Artifact,
  initialView = InboxDesignView.Inbox,
  notifications = inboxDesignNotifications,
  priority = InboxPriorityTreatment.Highlight,
}: InboxV2DesignProps) {
  const state = useInboxV2DesignState({
    initialGrouping,
    initialPersonalState: inboxDesignPersonalState,
    initialView,
    seed: notifications,
  });
  const separate = feeds === InboxFeedLayout.Separate;
  const onActivity = state.view === InboxDesignView.Activity;
  const preview = state.selected ?? state.visible[0] ?? null;

  const list = onActivity ? (
    <ActivityFeed items={activity} />
  ) : (
    <InboxListBody
      grouping={
        initialGrouping === InboxGrouping.None
          ? InboxGrouping.None
          : state.grouping
      }
      priority={priority}
      state={state}
    />
  );

  const toolbar = (
    <InboxToolbar
      priority={priority}
      separate={separate}
      showGrouping={initialGrouping !== InboxGrouping.None}
      state={state}
    />
  );

  return (
    <PageChrome
      actions={
        separate ? (
          <FeedSwitch onActivity={onActivity} onChange={state.setView} />
        ) : undefined
      }
      breadcrumbs={[
        {
          label: onActivity && separate ? "Activity" : "Inbox",
          isCurrent: true,
        },
      ]}
    >
      {toolbar}
      <div className="flex min-h-0 flex-1">
        <section
          aria-label={onActivity ? "Activity" : "Inbox"}
          className={cn(
            "min-h-0 shrink-0 overflow-auto",
            onActivity ? "flex-1" : "w-full border-r lg:w-[430px]",
            !onActivity && state.selected && "hidden lg:block"
          )}
        >
          {list}
        </section>
        {onActivity ? null : (
          <section
            className={cn(
              "min-h-0 min-w-0 flex-1 overflow-hidden",
              !state.selected && "hidden lg:block"
            )}
          >
            {preview ? (
              <AnchoredPreview
                archived={state.handlers.isArchived(preview.id)}
                bookmarked={state.handlers.isBookmarked(preview.id)}
                onArchive={() => state.handlers.onArchive(preview.id)}
                onBack={state.clearSelection}
                onBookmark={() => state.handlers.onBookmark(preview.id)}
                onSessionComment={(body) =>
                  state.handlers.onReply(preview.id, body)
                }
                thread={preview.thread}
                view={InboxView.All}
              />
            ) : (
              <InboxEmpty view={InboxView.Attention} />
            )}
          </section>
        )}
      </div>
    </PageChrome>
  );
}

type DesignState = ReturnType<typeof useInboxV2DesignState>;

function InboxListBody({
  grouping,
  priority,
  state,
}: {
  grouping: InboxGrouping;
  priority: InboxPriorityTreatment;
  state: DesignState;
}) {
  if (!state.visible.length) {
    return (
      <InboxEmpty
        view={
          {
            [InboxDesignView.Inbox]: InboxView.Attention,
            [InboxDesignView.Priority]: InboxView.Attention,
            [InboxDesignView.Bookmarks]: InboxView.Bookmarks,
            [InboxDesignView.Archive]: InboxView.Archive,
            [InboxDesignView.Activity]: InboxView.Updates,
          }[state.view]
        }
      />
    );
  }
  return (
    <NotificationList
      grouping={grouping}
      handlers={state.handlers}
      notifications={state.visible}
      priority={priority}
      selectedId={state.selected?.id ?? null}
      view={state.view}
    />
  );
}

const viewLabels: Record<InboxDesignView, string> = {
  [InboxDesignView.Priority]: "Priority",
  [InboxDesignView.Inbox]: "Inbox",
  [InboxDesignView.Activity]: "Activity",
  [InboxDesignView.Bookmarks]: "Bookmarks",
  [InboxDesignView.Archive]: "Archive",
};

const viewIcons: Record<InboxDesignView, typeof InboxIcon> = {
  [InboxDesignView.Priority]: ZapIcon,
  [InboxDesignView.Inbox]: InboxIcon,
  [InboxDesignView.Activity]: ActivityIcon,
  [InboxDesignView.Bookmarks]: BookmarkIcon,
  [InboxDesignView.Archive]: ArchiveIcon,
};

function InboxToolbar({
  priority,
  separate,
  showGrouping,
  state,
}: {
  priority: InboxPriorityTreatment;
  separate: boolean;
  showGrouping: boolean;
  state: DesignState;
}) {
  const views = Object.values(InboxDesignView).filter(
    (view) =>
      !(separate && view === InboxDesignView.Activity) &&
      (view !== InboxDesignView.Priority ||
        priority === InboxPriorityTreatment.Tab)
  );
  if (separate && state.view === InboxDesignView.Activity) {
    return null;
  }
  return (
    <div className="shrink-0 border-b">
      <div className="flex min-h-11 items-center gap-1 overflow-x-auto px-3">
        {views.map((view) => (
          <ViewButton
            active={state.view === view}
            key={view}
            onClick={() => state.setView(view)}
            view={view}
          >
            <ViewCount state={state} view={view} />
          </ViewButton>
        ))}
      </div>
      {state.view === InboxDesignView.Activity ? null : (
        <div className="flex min-h-11 flex-wrap items-center gap-1.5 border-t px-3 py-1.5">
          {Object.values(InboxQuickFilter).map((filter) => (
            <Button
              aria-pressed={state.quickFilters.includes(filter)}
              className={cn(
                state.quickFilters.includes(filter) &&
                  "border-primary/40 bg-primary/10"
              )}
              key={filter}
              onClick={() => state.toggleQuickFilter(filter)}
              size="sm"
              variant="outline"
            >
              {filter === InboxQuickFilter.OwnedByMe
                ? "Owned by me"
                : "Direct mentions"}
            </Button>
          ))}
          {showGrouping ? (
            <ToggleGroup
              className="ml-1"
              onValueChange={(value) => {
                if (value) {
                  state.setGrouping(value as InboxGrouping);
                }
              }}
              size="sm"
              type="single"
              value={state.grouping}
              variant="outline"
            >
              <ToggleGroupItem value={InboxGrouping.Artifact}>
                By artifact
              </ToggleGroupItem>
              <ToggleGroupItem value={InboxGrouping.Project}>
                By project
              </ToggleGroupItem>
            </ToggleGroup>
          ) : null}
          <span className="ml-auto flex items-center gap-1">
            <Button onClick={state.markAllRead} size="sm" variant="ghost">
              <CheckCheckIcon /> Mark all read
            </Button>
            <Button onClick={state.archiveAll} size="sm" variant="ghost">
              <ArchiveIcon /> Archive all
            </Button>
          </span>
        </div>
      )}
    </div>
  );
}

function ViewCount({
  state,
  view,
}: {
  state: DesignState;
  view: InboxDesignView;
}) {
  if (view === InboxDesignView.Inbox && state.badgeCount) {
    return (
      <Badge className="tabular-nums" variant="error">
        {state.badgeCount}
      </Badge>
    );
  }
  if (view === InboxDesignView.Priority && state.priorityCount) {
    return (
      <Badge className="tabular-nums" variant="secondary">
        {state.priorityCount}
      </Badge>
    );
  }
  return null;
}

function ViewButton({
  active,
  children,
  onClick,
  view,
}: {
  active: boolean;
  children?: ReactNode;
  onClick: () => void;
  view: InboxDesignView;
}) {
  const Icon = viewIcons[view];
  return (
    <Button
      aria-pressed={active}
      className={cn("shrink-0", active && "bg-muted")}
      onClick={onClick}
      size="sm"
      variant="ghost"
    >
      <Icon />
      {viewLabels[view]}
      {children}
    </Button>
  );
}

function FeedSwitch({
  onActivity,
  onChange,
}: {
  onActivity: boolean;
  onChange: (view: InboxDesignView) => void;
}) {
  const target = onActivity ? InboxDesignView.Inbox : InboxDesignView.Activity;
  const Icon = viewIcons[target];
  return (
    <Button onClick={() => onChange(target)} size="sm" variant="outline">
      <Icon />
      {viewLabels[target]}
    </Button>
  );
}
