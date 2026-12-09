import { describe, expect, it } from "vitest";
import { findSpecializedArtifactFixture } from "../../../../shell/v2/components/web-master-preview/components/specialized-artifact-route-resolution";
import {
  InboxArtifactType,
  type InboxNotification,
  inboxNotifications,
  NotificationCategory,
  NotificationType,
  type OwnedArtifact,
  ownedArtifacts,
  personIdByName,
} from "../inbox-notifications-fixtures";
import {
  countInboxBadge,
  EMPTY_INBOX_FILTERS,
  EMPTY_MY_ARTIFACTS_FILTERS,
  type InboxFilterContext,
  InboxPreset,
  InboxScope,
  isFacetFilterActive,
  matchesFrom,
  myArtifactStatusOptions,
  selectInboxNotifications,
  selectMyArtifacts,
  withInboxScope,
} from "../inbox-notifications-model";

const context: InboxFilterContext = {
  archivedIds: ["thread-session-1"],
  bookmarkedIds: ["thread-document-1"],
  ownedArtifactIds: ["DOC-184"],
  personIdByName,
};

function ids(rows: readonly { id: string }[]) {
  return rows.map((row) => row.id);
}

function byId(id: string): InboxNotification {
  const row = inboxNotifications.find((notification) => notification.id === id);
  if (!row) {
    throw new Error(`fixture ${id} missing`);
  }
  return row;
}

describe("selectInboxNotifications (PRD-830 section 6)", () => {
  it("hides archived rows unless the Archived filter is on", () => {
    const open = ids(
      selectInboxNotifications(inboxNotifications, EMPTY_INBOX_FILTERS, context)
    );
    expect(open).not.toContain("thread-session-1");
    const archived = ids(
      selectInboxNotifications(
        inboxNotifications,
        { ...EMPTY_INBOX_FILTERS, archived: true },
        context
      )
    );
    expect(archived).toEqual(["thread-session-1"]);
  });

  it("sorts by latest activity, newest first", () => {
    const sorts = selectInboxNotifications(
      inboxNotifications,
      EMPTY_INBOX_FILTERS,
      context
    ).map((row) => row.thread.sort);
    expect(sorts).toEqual([...sorts].sort((a, b) => b - a));
  });

  it("combines filters with AND", () => {
    const rows = selectInboxNotifications(
      inboxNotifications,
      {
        ...EMPTY_INBOX_FILTERS,
        unread: true,
        categories: [NotificationCategory.Direct],
        artifactTypes: [InboxArtifactType.Document],
      },
      context
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.thread.unread).toBe(true);
      expect(row.type).not.toBe(NotificationType.ThreadReply);
      expect(row.type).not.toBe(NotificationType.SubscribedArtifactComment);
      expect(row.artifactType).toBe(InboxArtifactType.Document);
    }
  });

  it("Owned by me reads ownership from the owned artifacts, not the row", () => {
    const rows = selectInboxNotifications(
      inboxNotifications,
      { ...EMPTY_INBOX_FILTERS, presets: [InboxPreset.OwnedByMe] },
      context
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.thread.artifactId === "DOC-184")).toBe(true);
    const noneOwned = selectInboxNotifications(
      inboxNotifications,
      { ...EMPTY_INBOX_FILTERS, presets: [InboxPreset.OwnedByMe] },
      { ...context, ownedArtifactIds: [] }
    );
    expect(noneOwned).toEqual([]);
  });

  it("Direct mentions keeps only mention rows", () => {
    const rows = selectInboxNotifications(
      inboxNotifications,
      { ...EMPTY_INBOX_FILTERS, presets: [InboxPreset.DirectMentions] },
      context
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.type === NotificationType.Mention)).toBe(
      true
    );
  });

  it("Bookmarked keeps only bookmarked rows", () => {
    expect(
      ids(
        selectInboxNotifications(
          inboxNotifications,
          { ...EMPTY_INBOX_FILTERS, bookmarked: true },
          context
        )
      )
    ).toEqual(["thread-document-1"]);
  });
});

describe("matchesFrom", () => {
  it("matches an earlier commenter, not only the latest author", () => {
    const row = byId("thread-document-1");
    expect(row.thread.author).toBe("Jordan Lee");
    expect(row.actorId).not.toBe("person-jordan");
    expect(matchesFrom(row, ["person-jordan"], personIdByName)).toBe(true);
    expect(matchesFrom(row, ["person-daveth"], personIdByName)).toBe(false);
  });

  it("matches the actor on a row with no thread", () => {
    const row = byId("event-ownership-change");
    expect(row.commentDriven).toBe(false);
    expect(matchesFrom(row, ["person-daveth"], personIdByName)).toBe(true);
    expect(matchesFrom(row, ["person-jordan"], personIdByName)).toBe(false);
  });
});

describe("countInboxBadge (PRD-830 section 8)", () => {
  it("counts unread rows that are not archived", () => {
    const unread = inboxNotifications.filter((row) => row.thread.unread);
    const archivedUnread = unread[0];
    expect(countInboxBadge(inboxNotifications, [])).toBe(unread.length);
    expect(countInboxBadge(inboxNotifications, [archivedUnread.id])).toBe(
      unread.length - 1
    );
  });
});

describe("My Artifacts (PRD-830 sections 5 and 6)", () => {
  it("sorts by updated, newest first, with a tiebreak on id", () => {
    const tied: OwnedArtifact[] = [
      { ...ownedArtifacts[0], id: "B-2" },
      { ...ownedArtifacts[0], id: "A-1" },
    ];
    expect(ids(selectMyArtifacts(tied, EMPTY_MY_ARTIFACTS_FILTERS))).toEqual([
      "A-1",
      "B-2",
    ]);
    const times = selectMyArtifacts(
      ownedArtifacts,
      EMPTY_MY_ARTIFACTS_FILTERS
    ).map((artifact) => artifact.updatedAt.getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
  });

  it("combines Project, Artifact type and Status, Status matching exactly", () => {
    const rows = selectMyArtifacts(ownedArtifacts, {
      projectIds: ["project-desktop"],
      artifactTypes: [InboxArtifactType.Session],
      statuses: [],
    });
    expect(ids(rows)).toEqual(["SES-8A02"]);
    const statusRows = selectMyArtifacts(ownedArtifacts, {
      ...EMPTY_MY_ARTIFACTS_FILTERS,
      statuses: ["Open"],
    });
    expect(ids(statusRows)).toEqual(["BR-1284"]);
  });

  it("a project filter never matches an artifact with no project", () => {
    const rows = selectMyArtifacts(ownedArtifacts, {
      ...EMPTY_MY_ARTIFACTS_FILTERS,
      projectIds: ["project-desktop", "project-artifacts", "project-website"],
    });
    expect(ids(rows)).not.toContain("SES-9F31");
  });

  it("offers each stored status present on the user's artifacts once", () => {
    const options = myArtifactStatusOptions(ownedArtifacts);
    const optionIds = options.map((option) => option.id);
    expect(new Set(optionIds).size).toBe(optionIds.length);
    expect(new Set(optionIds)).toEqual(
      new Set(ownedArtifacts.map((artifact) => artifact.status))
    );
  });
});

describe("Inbox update tabs (ISS-14014, 2026-11-11)", () => {
  it("Inbox shows read and unread rows, never archived ones", () => {
    const rows = selectInboxNotifications(
      inboxNotifications,
      withInboxScope(
        { ...EMPTY_INBOX_FILTERS, unread: true },
        InboxScope.Inbox
      ),
      context
    );
    expect(rows.some((row) => row.thread.unread)).toBe(true);
    expect(rows.some((row) => !row.thread.unread)).toBe(true);
    expect(ids(rows)).not.toContain("thread-session-1");
  });

  it("each tab keeps the preset and facets; only menu filters narrow it", () => {
    for (const scope of Object.values(InboxScope)) {
      const presetOnly = withInboxScope(
        { ...EMPTY_INBOX_FILTERS, presets: [InboxPreset.DirectMentions] },
        scope
      );
      expect(presetOnly.presets).toEqual([InboxPreset.DirectMentions]);
      expect(isFacetFilterActive(presetOnly)).toBe(false);
      expect(
        isFacetFilterActive({
          ...presetOnly,
          categories: [NotificationCategory.Direct],
        })
      ).toBe(true);
    }
  });
});

describe("ISS-2481 (Nerys, 2026-11-16)", () => {
  it("shows the shared FEA-2481 issue as ISS-2481 and links to a route that resolves", () => {
    const row = byId("thread-issue-2");
    expect(row.thread.artifactId).toBe("ISS-2481");
    expect(row.thread.href).not.toContain("FEA-2481");
    const routeKey = new URL(row.thread.href, "https://x").pathname
      .split("/")
      .at(-1);
    expect(
      findSpecializedArtifactFixture("issues-v2", routeKey ?? "")?.title
    ).toBe(row.thread.artifactTitle);
  });
});
