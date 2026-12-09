import { describe, expect, it } from "vitest";
import {
  type InboxNotification,
  inboxDesignNotifications,
  inboxProjects,
  NotificationReason,
} from "../inbox-v2-design-fixtures";
import {
  countBadge,
  countPriority,
  groupNotifications,
  InboxDesignView,
  InboxGrouping,
  InboxQuickFilter,
  isPriorityNotification,
  selectViewNotifications,
} from "../inbox-v2-design-model";

const NO_PERSONAL_STATE = { archivedIds: [], bookmarkedIds: [] };

function byId(id: string): InboxNotification {
  const found = inboxDesignNotifications.find((item) => item.id === id);
  if (!found) {
    throw new Error(`fixture ${id} missing`);
  }
  return found;
}

describe("inbox v2 design model", () => {
  it("highlights mentions, agent questions and review requests only (ISS-13784)", () => {
    const highlighted = inboxDesignNotifications
      .filter(isPriorityNotification)
      .map((item) => item.reason);
    expect(new Set(highlighted)).toEqual(
      new Set([
        NotificationReason.Mention,
        NotificationReason.AgentQuestion,
        NotificationReason.ReviewRequest,
      ])
    );
  });

  it("drops the highlight once a priority thread is resolved", () => {
    const mention = byId("thread-document-1");
    expect(isPriorityNotification(mention)).toBe(true);
    expect(
      isPriorityNotification({
        ...mention,
        thread: { ...mention.thread, resolved: true },
      })
    ).toBe(false);
  });

  it("counts unread, unarchived, unresolved rows on the badge", () => {
    const unread = inboxDesignNotifications.filter(
      (item) => item.thread.unread
    );
    expect(countBadge(inboxDesignNotifications, [])).toBe(unread.length);
    expect(countBadge(inboxDesignNotifications, [unread[0].id])).toBe(
      unread.length - 1
    );
  });

  it("keeps every thread on one artifact as its own row (ISS-13783)", () => {
    const groups = groupNotifications(
      inboxDesignNotifications,
      InboxGrouping.Artifact,
      inboxProjects
    );
    const doc = groups.find((group) => group.artifactId === "DOC-184");
    const docRows = inboxDesignNotifications.filter(
      (item) => item.thread.artifactId === "DOC-184"
    );
    expect(doc?.notifications).toHaveLength(docRows.length);
    expect(docRows.length).toBeGreaterThan(1);
    expect(doc?.unreadCount).toBe(
      docRows.filter((item) => item.thread.unread).length
    );
  });

  it("puts several artifacts in one project group", () => {
    const groups = groupNotifications(
      inboxDesignNotifications,
      InboxGrouping.Project,
      inboxProjects
    );
    const artifacts = groups.find((group) => group.title === "Desktop app");
    expect(
      new Set(artifacts?.notifications.map((item) => item.thread.artifactId))
    ).toEqual(new Set(["SES-9F31", "BR-1284"]));
  });

  it("archive hides a row from the inbox without resolving it", () => {
    const id = "thread-branch-1";
    const state = { archivedIds: [id], bookmarkedIds: [] };
    const inbox = selectViewNotifications(
      inboxDesignNotifications,
      InboxDesignView.Inbox,
      state
    );
    const archive = selectViewNotifications(
      inboxDesignNotifications,
      InboxDesignView.Archive,
      state
    );
    expect(inbox.map((item) => item.id)).not.toContain(id);
    expect(archive.map((item) => item.id)).toEqual([id]);
    expect(archive[0].thread.resolved).toBe(false);
  });

  it("Owned by me keeps a mention on an owned artifact (whitlockk, #9667)", () => {
    const owned = selectViewNotifications(
      inboxDesignNotifications,
      InboxDesignView.Inbox,
      NO_PERSONAL_STATE,
      [InboxQuickFilter.OwnedByMe]
    ).map((item) => item.id);
    expect(owned).toContain("thread-document-1");
    expect(owned).not.toContain("thread-session-1");
    expect(
      selectViewNotifications(
        inboxDesignNotifications,
        InboxDesignView.Inbox,
        NO_PERSONAL_STATE,
        [InboxQuickFilter.OwnedByMe, InboxQuickFilter.DirectMentions]
      ).map((item) => item.id)
    ).toEqual(["thread-document-1"]);
  });

  it("applies the Direct mentions quick filter", () => {
    const rows = selectViewNotifications(
      inboxDesignNotifications,
      InboxDesignView.Inbox,
      NO_PERSONAL_STATE,
      [InboxQuickFilter.DirectMentions]
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(
      rows.every((item) => item.reason === NotificationReason.Mention)
    ).toBe(true);
  });

  it("the Priority view holds only unarchived priority rows (ISS-13784 tab)", () => {
    const archivedPriority = "thread-session-1";
    const rows = selectViewNotifications(
      inboxDesignNotifications,
      InboxDesignView.Priority,
      { archivedIds: [archivedPriority], bookmarkedIds: [] }
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every(isPriorityNotification)).toBe(true);
    expect(rows.map((item) => item.id)).not.toContain(archivedPriority);
    expect(countPriority(inboxDesignNotifications, [archivedPriority])).toBe(
      rows.filter((item) => item.thread.unread).length
    );
  });

  it("never shows notifications in the Activity view", () => {
    expect(
      selectViewNotifications(
        inboxDesignNotifications,
        InboxDesignView.Activity,
        NO_PERSONAL_STATE
      )
    ).toEqual([]);
  });
});
