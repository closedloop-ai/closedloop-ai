import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";
import { hoverAvatar } from "@repo/design-system/__tests__/support/avatar-hover";
import { SidebarProvider } from "@repo/design-system/components/ui/sidebar";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InboxNotificationRow } from "../inbox-notification-row";
import {
  inboxNotifications,
  inboxNotificationsPersonalState,
  NotificationCategory,
  ownedArtifacts,
} from "../inbox-notifications-fixtures";
import {
  EMPTY_INBOX_FILTERS,
  EMPTY_MY_ARTIFACTS_FILTERS,
  type InboxFilters,
  InboxScope,
  withInboxScope,
} from "../inbox-notifications-model";
import { inboxFilterSlots } from "../inbox-notifications-toolbar";
import { InboxTab, InboxV2Notifications } from "../inbox-v2-notifications";
import { InboxV2NotificationsUpdate } from "../inbox-v2-notifications-update";
import { useInboxNotificationsState } from "../use-inbox-notifications-state";

const REMOVE_CATEGORY_CHIP = /^Remove Category:/;
const REMOVE_STATUS_CHIP = /^Remove Status:/;
const FROM_OTTILIE = /from Ottilie Eastwick$/;
const COMPOSER = "Reply or add others with @";
const REPLY = /^Reply$/;
const DUPLICATE_KEY = /same key/;
const INBOX_LIST = /^Inbox$/;
const TAB_NAMES = [/^@Mentioned$/, /^Bookmarked$/, /^Archived$/, /^All$/];

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("removing a chip with several selected values (PR #9876 review)", () => {
  it("clears every Inbox value, not all but one", () => {
    let latest: InboxFilters = EMPTY_INBOX_FILTERS;
    function Harness() {
      const [filters, setFilters] = useState(
        withInboxScope(
          {
            ...EMPTY_INBOX_FILTERS,
            categories: [
              NotificationCategory.Direct,
              NotificationCategory.Conversation,
            ],
          },
          InboxScope.Inbox
        )
      );
      latest = filters;
      const slots = inboxFilterSlots({ filters, onChange: setFilters });
      return (
        <>
          {slots.filterPopover}
          {slots.activeFilters}
        </>
      );
    }
    render(
      <TooltipProvider>
        <Harness />
      </TooltipProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: REMOVE_CATEGORY_CHIP }));
    expect(latest.categories).toEqual([]);
    expect(
      screen.queryByRole("button", { name: REMOVE_CATEGORY_CHIP })
    ).toBeNull();
  });

  it("clears every My Artifacts status, not all but one", () => {
    render(
      <SidebarProvider>
        <InboxV2Notifications
          initialMyArtifactsFilters={{
            ...EMPTY_MY_ARTIFACTS_FILTERS,
            statuses: [DocumentStatus.InReview, IssueStatus.Todo],
          }}
          initialTab={InboxTab.MyArtifacts}
        />
      </SidebarProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: REMOVE_STATUS_CHIP }));
    expect(
      screen.queryByRole("button", { name: REMOVE_STATUS_CHIP })
    ).toBeNull();
  });
});

describe("a collapsed row describes one message (PR #9876 review)", () => {
  it("dates and names the row by the reply its preview shows", () => {
    const notification = inboxNotifications.find(
      (row) => row.id === "thread-document-1"
    );
    if (!notification) {
      throw new Error("fixture thread-document-1 missing");
    }
    const last = notification.thread.replies.at(-1);
    if (!last) {
      throw new Error("fixture thread-document-1 has no replies");
    }
    function Harness() {
      const state = useInboxNotificationsState({
        initialPersonalState: inboxNotificationsPersonalState,
        ownedArtifacts,
        seed: inboxNotifications,
      });
      return (
        <InboxNotificationRow
          notification={notification ?? inboxNotifications[0]}
          state={state}
        />
      );
    }
    render(
      <TooltipProvider>
        <Harness />
      </TooltipProvider>
    );
    const header = screen.getByRole("button", { expanded: false });
    expect(header).toHaveAccessibleName(FROM_OTTILIE);
    expect(last.author).toBe("Ottilie Eastwick");
    expect(header).toHaveTextContent(last.time);
    expect(header).not.toHaveTextContent(notification.thread.time);
    expect(header).toHaveTextContent(last.body);

    vi.useFakeTimers();
    const avatars = header.querySelectorAll('[data-slot="avatar"]');
    expect(avatars).toHaveLength(1);
    const [avatar] = avatars;
    if (!avatar) {
      throw new Error("no preview avatar rendered");
    }
    hoverAvatar(avatar);
    expect(screen.getAllByRole("tooltip")).toHaveLength(1);
    expect(screen.getByRole("tooltip")).toHaveTextContent(last.author);
  });
});

describe("an open row's conversation (PR #9876 review)", () => {
  it("keeps two identical replies posted from the composer apart", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    function Harness() {
      const state = useInboxNotificationsState({
        initialPersonalState: inboxNotificationsPersonalState,
        initialSelectedId: "thread-document-1",
        ownedArtifacts,
        seed: inboxNotifications,
      });
      const notification = state.visible.find(
        (row) => row.id === "thread-document-1"
      );
      return notification ? (
        <InboxNotificationRow notification={notification} state={state} />
      ) : null;
    }
    render(
      <TooltipProvider>
        <Harness />
      </TooltipProvider>
    );
    for (let posted = 0; posted < 2; posted += 1) {
      fireEvent.change(screen.getByPlaceholderText(COMPOSER), {
        target: { value: "Same note" },
      });
      fireEvent.click(screen.getByRole("button", { name: REPLY }));
    }
    expect(screen.getAllByText("Same note")).toHaveLength(2);
    const keyWarnings = errors.mock.calls.filter((call) =>
      call.some((part) => DUPLICATE_KEY.test(String(part)))
    );
    errors.mockRestore();
    expect(keyWarnings).toEqual([]);
  });
});

describe("each tab opens on its first row (Nerys, 2026-11-16)", () => {
  it("opens All and every other notification tab on a different first row", () => {
    const navigation = createMemoryNavigation({ initialPath: "/inbox" });
    render(
      <NavigationProvider adapter={navigation.adapter}>
        <SidebarProvider>
          <TooltipProvider>
            <InboxV2NotificationsUpdate />
          </TooltipProvider>
        </SidebarProvider>
      </NavigationProvider>
    );
    const opened: string[] = [];
    for (const tab of TAB_NAMES) {
      fireEvent.mouseDown(screen.getByRole("tab", { name: tab }));
      const rows = screen.getAllByRole("button", { expanded: true });
      expect(rows).toHaveLength(1);
      const first = within(
        screen.getByRole("region", { name: INBOX_LIST })
      ).getAllByRole("listitem")[0];
      expect(first).toContainElement(rows[0]);
      opened.push(rows[0].textContent ?? "");
    }
    expect(new Set(opened).size).toBe(TAB_NAMES.length);
  });

  it("shows the no-selection state once the open row is closed", () => {
    const navigation = createMemoryNavigation({ initialPath: "/inbox" });
    render(
      <NavigationProvider adapter={navigation.adapter}>
        <SidebarProvider>
          <TooltipProvider>
            <InboxV2NotificationsUpdate />
          </TooltipProvider>
        </SidebarProvider>
      </NavigationProvider>
    );
    expect(
      screen.queryByRole("heading", { name: "No notification selected" })
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { expanded: true }));
    expect(
      screen.queryByRole("button", { expanded: true })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "No notification selected" })
    ).toBeInTheDocument();
  });
});
