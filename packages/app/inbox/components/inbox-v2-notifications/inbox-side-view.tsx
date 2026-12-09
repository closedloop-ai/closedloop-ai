"use client";

import { Button } from "@repo/design-system/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/design-system/components/ui/dropdown-menu";
import { BellIcon, BellOffIcon, ChevronDownIcon } from "lucide-react";
import { AnchoredPreview } from "../web-master-preview/inbox-v2-preview";
import { InboxView } from "../web-master-preview/inbox-v2-threads";
import type { InboxNotification } from "./inbox-notifications-fixtures";
import { subscriptionLabels } from "./inbox-notifications-labels";
import type { InboxNotificationsState } from "./use-inbox-notifications-state";

export function InboxSideView({
  notification,
  state,
}: {
  notification: InboxNotification;
  state: InboxNotificationsState;
}) {
  return (
    <AnchoredPreview
      actions={<SubscriptionMenu notification={notification} state={state} />}
      archived={state.archivedIds.includes(notification.id)}
      bookmarked={state.bookmarkedIds.includes(notification.id)}
      onArchive={() => state.toggleArchived(notification.id)}
      onBack={state.clearSelection}
      onBookmark={() => state.toggleBookmarked(notification.id)}
      onSessionComment={(body) => state.reply(notification.id, body)}
      thread={notification.thread}
      view={state.filters.archived ? InboxView.Archive : InboxView.All}
    />
  );
}

function SubscriptionMenu({
  notification,
  state,
}: {
  notification: InboxNotification;
  state: InboxNotificationsState;
}) {
  const artifactId = notification.thread.artifactId;
  const mentionsOnly = state.mentionsOnlyArtifactIds.includes(artifactId);
  const threadSubscribed =
    notification.commentDriven &&
    !state.unsubscribedThreadIds.includes(notification.id);
  const Icon = mentionsOnly ? BellOffIcon : BellIcon;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="ghost">
          <Icon />
          {mentionsOnly
            ? subscriptionLabels.mentionsOnly
            : subscriptionLabels.subscribed}
          <ChevronDownIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => state.toggleMentionsOnly(artifactId)}>
          {mentionsOnly
            ? subscriptionLabels.optBackIn
            : subscriptionLabels.optOut}
        </DropdownMenuItem>
        {threadSubscribed ? (
          <DropdownMenuItem
            onSelect={() => state.unsubscribeThread(notification.id)}
          >
            {subscriptionLabels.unsubscribe}
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
