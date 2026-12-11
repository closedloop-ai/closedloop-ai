import { badgeVariants } from "@repo/design-system/components/ui/badge";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { tagChipClassName } from "../../../../shared/components/tag-chip";
import {
  INBOX_REASON_TONES,
  REPLIES_TAG_TONE,
} from "../../../lib/inbox-reason-colors";
import { InboxNotificationRow } from "../inbox-notification-row";
import {
  type InboxNotification,
  inboxNotifications,
  inboxNotificationsPersonalState,
  NotificationType,
  ownedArtifacts,
} from "../inbox-notifications-fixtures";
import { notificationTypeLabels } from "../inbox-notifications-labels";
import { InboxNotificationList } from "../inbox-notifications-list";
import { useInboxNotificationsState } from "../use-inbox-notifications-state";

afterEach(() => {
  cleanup();
});

function notificationOf(type: NotificationType): InboxNotification {
  const notification = inboxNotifications.find((row) => row.type === type);
  if (!notification) {
    throw new Error(`no ${type} fixture`);
  }
  return notification;
}

const SEED = [
  NotificationType.SubscribedArtifactComment,
  NotificationType.OwnershipChange,
  NotificationType.ThreadReply,
  NotificationType.Mention,
].map(notificationOf);

function useHarnessState() {
  return useInboxNotificationsState({
    initialPersonalState: inboxNotificationsPersonalState,
    ownedArtifacts,
    seed: SEED,
  });
}

function RowHarness() {
  const state = useHarnessState();
  return (
    <>
      {SEED.map((notification) => (
        <InboxNotificationRow
          key={notification.id}
          notification={notification}
          state={state}
        />
      ))}
    </>
  );
}

function ListHarness() {
  const state = useHarnessState();
  return <InboxNotificationList notifications={SEED} state={state} />;
}

function pillOf(type: NotificationType) {
  return screen.getByText(notificationTypeLabels[type]);
}

describe("notification type pill colors (ISS-14487)", () => {
  it.each([
    ["row", RowHarness],
    ["list", ListHarness],
  ])("colors the %s's type pill by INBOX_REASON_TONES", (_surface, Harness) => {
    render(
      <TooltipProvider>
        <Harness />
      </TooltipProvider>
    );
    expect(pillOf(NotificationType.OwnershipChange).className).not.toBe(
      pillOf(NotificationType.SubscribedArtifactComment).className
    );
    for (const { type } of SEED) {
      const tone = INBOX_REASON_TONES[type];
      const classes = pillOf(type).className.split(" ");
      if (tone === REPLIES_TAG_TONE) {
        expect(classes).toEqual(
          expect.arrayContaining(
            badgeVariants({ variant: "secondary" }).split(" ")
          )
        );
      } else {
        expect(classes).toEqual(
          expect.arrayContaining([
            ...tagChipClassName(tone)
              .split(" ")
              .filter((token) => token !== "border-current"),
            "border-transparent",
          ])
        );
      }
    }
  });
});
