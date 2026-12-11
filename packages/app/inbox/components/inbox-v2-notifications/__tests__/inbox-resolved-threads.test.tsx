import { SidebarProvider } from "@repo/design-system/components/ui/sidebar";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { fireEvent, render, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  INBOX_VIEWER,
  inboxNotifications,
  inboxNotificationsPersonalState,
  ownedArtifacts,
  personIdByName,
} from "../inbox-notifications-fixtures";
import { inboxLabels } from "../inbox-notifications-labels";
import {
  EMPTY_INBOX_FILTERS,
  selectInboxNotifications,
} from "../inbox-notifications-model";
import { InboxV2NotificationsUpdate } from "../inbox-v2-notifications-update";

const RESOLVED_THREAD_ID = "thread-branch-2";
const LONG_THREAD_ID = "thread-branch-1";
const OWN_REPLY_THREAD_ID = "thread-issue-2";
const DOC_THREAD_ID = "thread-document-1";
const NEW_DOT = ".rounded-full.bg-primary.size-2";
const REPLIES_BADGE = /^\d+ repl(y|ies)$/;
const OWN_GITHUB_REPLY =
  "Agreed. Switched it to the generator's limit constant.";

function renderInbox(initialSelectedId: string | null = null) {
  const onBadgeCountChange = vi.fn();
  const navigation = createMemoryNavigation({ initialPath: "/inbox" });
  render(
    <NavigationProvider adapter={navigation.adapter}>
      <SidebarProvider>
        <TooltipProvider>
          <InboxV2NotificationsUpdate
            initialSelectedId={initialSelectedId}
            onBadgeCountChange={onBadgeCountChange}
          />
        </TooltipProvider>
      </SidebarProvider>
    </NavigationProvider>
  );
  return { onBadgeCountChange };
}

function rowOf(threadId: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(
    `article[data-thread-id="${threadId}"]`
  );
  if (!row) {
    throw new Error(`row ${threadId} not rendered`);
  }
  return row;
}

function summaryOf(row: HTMLElement): HTMLElement {
  const button = row.querySelector<HTMLElement>("button[aria-expanded]");
  if (!button) {
    throw new Error("row has no summary button");
  }
  return button;
}

describe("resolved threads and the user's own replies (Marisol Ashgrove, 2026-11-19, ISS-14492)", () => {
  it("collapses a resolved thread to one line with a Resolved tag", () => {
    renderInbox();
    const row = rowOf(RESOLVED_THREAD_ID);
    const summary = summaryOf(row);
    expect(row.dataset.resolved).toBe("true");
    expect(row.dataset.stacked).toBe("false");
    expect(within(summary).getByText(inboxLabels.resolved)).toBeInTheDocument();
    expect(within(summary).queryByText(REPLIES_BADGE)).not.toBeInTheDocument();
    expect(within(summary).queryByText(OWN_GITHUB_REPLY)).toBeNull();
    expect(row.querySelector(NEW_DOT)).toBeNull();
  });

  it("opens a resolved thread to its conversation, with the user's GitHub reply never new", () => {
    renderInbox(RESOLVED_THREAD_ID);
    const row = rowOf(RESOLVED_THREAD_ID);
    const comments = [...row.querySelectorAll<HTMLElement>("[data-new]")];
    expect(comments).toHaveLength(2);
    expect(comments.map((comment) => comment.dataset.new)).toEqual([
      "false",
      "false",
    ]);
    expect(within(row).getByText(INBOX_VIEWER.githubLogin)).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Reopen" })).toBeVisible();
  });

  it("does not count the user's own reply as a reply", () => {
    renderInbox();
    const row = rowOf(OWN_REPLY_THREAD_ID);
    expect(
      within(summaryOf(row)).queryByText(REPLIES_BADGE)
    ).not.toBeInTheDocument();
  });

  it("keeps a thread where someone else replied prominent", () => {
    renderInbox(DOC_THREAD_ID);
    const row = rowOf(LONG_THREAD_ID);
    expect(row.dataset.resolved).toBe("false");
    expect(row.dataset.unread).toBe("true");
    expect(within(summaryOf(row)).getByText("3 replies")).toBeInTheDocument();
    expect(row.querySelector(NEW_DOT)).not.toBeNull();
  });

  it("collapses a thread resolved from its row and takes it off the badge", () => {
    const { onBadgeCountChange } = renderInbox(DOC_THREAD_ID);
    const before = onBadgeCountChange.mock.lastCall?.[0];
    const row = rowOf(LONG_THREAD_ID);
    fireEvent.click(
      within(row).getByRole("button", { name: "Resolve comment" })
    );
    expect(row.dataset.resolved).toBe("true");
    expect(within(summaryOf(row)).queryByText("3 replies")).toBeNull();
    expect(row.querySelector(NEW_DOT)).toBeNull();
    expect(onBadgeCountChange.mock.lastCall?.[0]).toBe(before - 1);
  });

  it("reopens a resolved thread as read, with nothing new", () => {
    renderInbox();
    const row = rowOf(RESOLVED_THREAD_ID);
    fireEvent.click(
      within(row).getByRole("button", { name: "Reopen comment" })
    );
    expect(row.dataset.resolved).toBe("false");
    expect(row.dataset.unread).toBe("false");
    expect(within(summaryOf(row)).queryByText(REPLIES_BADGE)).toBeNull();
    expect(row.querySelector(NEW_DOT)).toBeNull();
  });

  it("finds the user's GitHub replies under From the user (PR #10118 review)", () => {
    const ottilie = personIdByName(INBOX_VIEWER.name);
    expect(personIdByName(INBOX_VIEWER.githubLogin)).toBe(ottilie);
    const visible = selectInboxNotifications(
      inboxNotifications,
      { ...EMPTY_INBOX_FILTERS, fromIds: [ottilie] },
      {
        ...inboxNotificationsPersonalState,
        ownedArtifactIds: ownedArtifacts.map(({ id }) => id),
        personIdByName,
      }
    );
    expect(visible.map(({ id }) => id)).toContain(RESOLVED_THREAD_ID);
  });
});
