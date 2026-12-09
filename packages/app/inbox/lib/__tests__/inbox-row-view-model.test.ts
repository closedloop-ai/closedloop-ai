import { NotificationType } from "@repo/api/src/types/notification";
import type { NotificationRow } from "@repo/api/src/types/notification-api";
import { describe, expect, it } from "vitest";
import { INBOX_COPY } from "../inbox-copy";
import { toInboxRowViewModel } from "../inbox-row-view-model";

const base = {
  id: "n1",
  type: NotificationType.Mention,
  category: "direct",
  reason: NotificationType.Mention,
  source: "native",
  readAt: null,
  archivedAt: null,
  bookmarkedAt: null,
  createdAt: "2026-11-11T00:00:00.000Z",
  lastActivityAt: "2026-11-11T00:00:00.000Z",
} as const;

function contentRow(payload: NotificationRow["payload"]): NotificationRow {
  return {
    ...base,
    noLongerAccessible: false,
    artifact: {
      id: "a1",
      type: "DOCUMENT",
      title: "Spec",
      projectId: null,
      project: null,
    },
    threadId: null,
    commentId: null,
    actor: { id: "u1", kind: "user", name: "Ada" },
    payload,
  } as NotificationRow;
}

describe("toInboxRowViewModel", () => {
  it("carries a resolved thread, and reads a missing field as not resolved (ISS-14492)", () => {
    const resolved = {
      ...contentRow(null),
      threadResolved: true,
    } as NotificationRow;
    expect(toInboxRowViewModel(resolved, INBOX_COPY).threadResolved).toBe(true);
    expect(
      toInboxRowViewModel(contentRow(null), INBOX_COPY).threadResolved
    ).toBe(false);
  });

  it("shows the snippet only when the payload parses", () => {
    expect(
      toInboxRowViewModel(contentRow({ snippet: "hi" }), INBOX_COPY).snippet
    ).toBe("hi");
    expect(
      toInboxRowViewModel(contentRow({ snippet: 3 }), INBOX_COPY).snippet
    ).toBeNull();
    expect(
      toInboxRowViewModel(contentRow(null), INBOX_COPY).snippet
    ).toBeNull();
    expect(
      toInboxRowViewModel(contentRow({ snippet: "" }), INBOX_COPY).snippet
    ).toBeNull();
  });

  it("carries a comment thread id and drops a document-body mention's synthetic key", () => {
    const threadId = "01a1eb35-1451-74e6-bd7c-fab7f1bb9a87";
    expect(
      toInboxRowViewModel(
        { ...contentRow(null), threadId } as NotificationRow,
        INBOX_COPY
      ).threadId
    ).toBe(threadId);
    expect(
      toInboxRowViewModel(
        { ...contentRow(null), threadId: "doc:a1:u1" } as NotificationRow,
        INBOX_COPY
      ).threadId
    ).toBeNull();
  });

  it("maps the reason through the copy table, not the raw type", () => {
    expect(toInboxRowViewModel(contentRow(null), INBOX_COPY).reasonLabel).toBe(
      INBOX_COPY.reasons[NotificationType.Mention]
    );
  });

  it("reads unread, archived and bookmarked from the state timestamps", () => {
    const view = toInboxRowViewModel(
      {
        ...contentRow(null),
        readAt: "2026-11-11T01:00:00.000Z",
        archivedAt: "2026-11-11T01:00:00.000Z",
        bookmarkedAt: null,
      },
      INBOX_COPY
    );
    expect(view).toMatchObject({
      unread: false,
      archived: true,
      bookmarked: false,
    });
  });

  it("carries a row without content with no title, actor, project or snippet", () => {
    const view = toInboxRowViewModel(
      {
        ...base,
        noLongerAccessible: true,
        artifact: null,
        threadId: null,
        commentId: null,
        actor: null,
        payload: null,
      } as NotificationRow,
      INBOX_COPY
    );
    expect(view).toMatchObject({
      noLongerAccessible: true,
      artifactTitle: null,
      artifactSlug: null,
      replyCount: null,
      actorName: null,
      projectName: null,
      snippet: null,
      artifactId: null,
      artifactType: null,
      threadId: null,
    });
  });
});

describe("toInboxRowViewModel project row", () => {
  const projectRow = (teamId: string | null) =>
    ({
      ...contentRow(null),
      artifact: null,
      project: { id: "p1", name: "Atlas", teamId },
    }) as NotificationRow;

  it("titles a row with no artifact by its project and routes to the project's screen", () => {
    const model = toInboxRowViewModel(projectRow("t1"), INBOX_COPY);

    expect(model.artifactTitle).toBe("Atlas");
    expect(model.projectRoute).toBe("/teams/t1/projects/p1");
  });

  it("has no route for a project on no team, and none for an artifact row", () => {
    expect(
      toInboxRowViewModel(projectRow(null), INBOX_COPY).projectRoute
    ).toBeNull();
    expect(
      toInboxRowViewModel(contentRow(null), INBOX_COPY).projectRoute
    ).toBeNull();
  });
});

describe("toInboxRowViewModel ownership line", () => {
  const people = {
    namesById: new Map([
      ["prev", "Ada"],
      ["me", "Sam"],
    ]),
    viewerId: "me",
  };
  const ownership = (payload: NotificationRow["payload"]) =>
    ({
      ...contentRow(payload),
      type: NotificationType.OwnershipChange,
      reason: NotificationType.OwnershipChange,
    }) as NotificationRow;
  const PREVIOUS_OWNER = "01a1eb35-1451-74e6-bd7c-fab7f1bb9a87";

  it("says the artifact was assigned to you when it was just created", () => {
    expect(
      toInboxRowViewModel(ownership({ created: true }), INBOX_COPY, people)
        .snippet
    ).toBe(INBOX_COPY.ownership.assignedToYou);
  });

  it("names the previous owner and the recipient on a reassignment", () => {
    const named = {
      namesById: new Map([
        [PREVIOUS_OWNER, "Ada"],
        ["me", "Sam"],
      ]),
      viewerId: "me",
    };

    expect(
      toInboxRowViewModel(
        ownership({ previousOwnerId: PREVIOUS_OWNER }),
        INBOX_COPY,
        named
      ).snippet
    ).toBe(INBOX_COPY.ownership.reassigned("Ada", "Sam"));
  });

  it("states nothing when a name is unknown or the row predates the facts", () => {
    expect(
      toInboxRowViewModel(
        ownership({ previousOwnerId: PREVIOUS_OWNER }),
        INBOX_COPY,
        people
      ).snippet
    ).toBeNull();
    expect(
      toInboxRowViewModel(ownership(null), INBOX_COPY, people).snippet
    ).toBeNull();
    expect(
      toInboxRowViewModel(
        ownership({ previousOwnerId: "not-a-uuid" }),
        INBOX_COPY
      ).snippet
    ).toBeNull();
  });

  it("leaves a comment snippet and other reasons alone", () => {
    expect(
      toInboxRowViewModel(contentRow({ created: true }), INBOX_COPY, people)
        .snippet
    ).toBeNull();
  });
});
