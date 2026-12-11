import { SidebarProvider } from "@repo/design-system/components/ui/sidebar";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { fireEvent, render, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { inboxNotifications } from "../inbox-notifications-fixtures";
import { inboxLabels } from "../inbox-notifications-labels";
import { InboxV2NotificationsUpdate } from "../inbox-v2-notifications-update";

const LONG_THREAD_ID = "thread-branch-1";
const SHORT_THREAD_ID = "thread-document-1";
const READ_THREAD_ID = "thread-branch-2";
const SHOW_EARLIER = /^Show \d+ earlier/;
const NEW_DOT = ".rounded-full.bg-primary.size-2";
const COMPOSER = "Reply or add others with @";
const REPLY = /^Reply$/;

function renderOpenOn(threadId: string) {
  const navigation = createMemoryNavigation({ initialPath: "/inbox" });
  render(
    <NavigationProvider adapter={navigation.adapter}>
      <SidebarProvider>
        <TooltipProvider>
          <InboxV2NotificationsUpdate initialSelectedId={threadId} />
        </TooltipProvider>
      </SidebarProvider>
    </NavigationProvider>
  );
  const row = document.querySelector<HTMLElement>(
    `article[data-thread-id="${threadId}"]`
  );
  if (!row) {
    throw new Error(`row ${threadId} not rendered`);
  }
  return row;
}

function commentCount(threadId: string): number {
  const notification = inboxNotifications.find(({ id }) => id === threadId);
  return 1 + (notification?.thread.replies.length ?? 0);
}

describe("new and earlier comments (Nerys, 2026-11-17, ISS-14014)", () => {
  it("collapses a long thread's earlier comments until expanded", () => {
    expect(commentCount(LONG_THREAD_ID)).toBeGreaterThan(10);
    const row = renderOpenOn(LONG_THREAD_ID);
    expect(row.querySelectorAll('[data-new="true"]')).toHaveLength(3);
    expect(within(row).getByText("3 replies")).toBeInTheDocument();
    expect(row.querySelector(NEW_DOT)).not.toBeNull();
    expect(row.querySelectorAll("[data-new]")).toHaveLength(4);
    fireEvent.click(
      within(row).getByRole("button", {
        name: inboxLabels.showEarlierComments(8),
      })
    );
    expect(row.querySelectorAll("[data-new]")).toHaveLength(
      commentCount(LONG_THREAD_ID)
    );
    expect(
      within(row).queryByRole("button", {
        name: inboxLabels.showEarlierComments(8),
      })
    ).not.toBeInTheDocument();
  });

  it("marks only the comments after the read cursor as new", () => {
    const row = renderOpenOn(SHORT_THREAD_ID);
    const comments = [...row.querySelectorAll<HTMLElement>("[data-new]")];
    expect(comments.map((comment) => comment.dataset.new)).toEqual([
      "false",
      "true",
      "false",
    ]);
    expect(
      within(row).queryByRole("button", { name: SHOW_EARLIER })
    ).not.toBeInTheDocument();
  });

  it("reads a thread through once it is closed and opened again", () => {
    const row = renderOpenOn(SHORT_THREAD_ID);
    const toggle = within(row).getAllByRole("button", { expanded: true })[0];
    fireEvent.click(toggle);
    fireEvent.click(within(row).getAllByRole("button", { expanded: false })[0]);
    expect(row.querySelectorAll('[data-new="true"]')).toHaveLength(0);
    expect(row.querySelector(NEW_DOT)).toBeNull();
    expect(within(row).queryByText("1 reply")).not.toBeInTheDocument();
  });

  it("reads a thread through once the user replies in it", () => {
    const row = renderOpenOn(SHORT_THREAD_ID);
    fireEvent.change(within(row).getByPlaceholderText(COMPOSER), {
      target: { value: "Thanks" },
    });
    fireEvent.click(within(row).getByRole("button", { name: REPLY }));
    expect(row.querySelectorAll('[data-new="true"]')).toHaveLength(0);
    expect(row.querySelector(NEW_DOT)).toBeNull();
  });

  it("clears the new replies when a collapsed thread is marked read (PR #9972 review)", () => {
    renderOpenOn(SHORT_THREAD_ID);
    const row = rowOf(LONG_THREAD_ID);
    expect(within(row).getByText("3 replies")).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "Mark read" }));
    expect(within(row).queryByText("3 replies")).not.toBeInTheDocument();
    fireEvent.click(within(row).getAllByRole("button", { expanded: false })[0]);
    expect(row.querySelectorAll('[data-new="true"]')).toHaveLength(0);
    expect(row.querySelector(NEW_DOT)).toBeNull();
  });

  it("keeps a thread marked unread while open unread after leaving it (PR #9972 review)", () => {
    const row = renderOpenOn(SHORT_THREAD_ID);
    fireEvent.click(within(row).getByRole("button", { name: "Mark unread" }));
    fireEvent.click(within(row).getAllByRole("button", { expanded: true })[0]);
    expect(row.dataset.unread).toBe("true");
    expect(row.querySelector(NEW_DOT)).not.toBeNull();
  });

  it("opens an already-read fixture with nothing new (PR #9972 review)", () => {
    const row = renderOpenOn(READ_THREAD_ID);
    expect(row.querySelectorAll('[data-new="true"]')).toHaveLength(0);
    expect(row.querySelector(NEW_DOT)).toBeNull();
  });
});

function rowOf(threadId: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(
    `article[data-thread-id="${threadId}"]`
  );
  if (!row) {
    throw new Error(`row ${threadId} not rendered`);
  }
  return row;
}
