import { randomUUID } from "node:crypto";
import { CommentSurface, CommentTargetType } from "@repo/api/src/types/comment";
import type { MentionRange } from "@repo/api/src/types/comment-mention-range";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { log } from "@repo/observability/log";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/app/search/search-index-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/app/search/search-index-service")>();
  return {
    ...actual,
    searchIndexService: {
      ...actual.searchIndexService,
      indexAfterCommit: vi.fn(),
      removeAfterCommit: vi.fn(),
    },
  };
});

import {
  type CommentTestOrg,
  commentTraceAnchor,
  seedCommentTestOrg,
} from "@/__tests__/support/comments/comment-service.test-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import {
  MENTION_RANGES_DROPPED_LOG_EVENT,
  MentionRangeDropReason,
  textBody,
} from "@/app/comments/mention-body";
import { commentsService } from "@/app/comments/service";
import { createCommentLiveState } from "./comment-capabilities";
import { presentCommentThreadDto } from "./comment-read";
import { readDocumentThreads } from "./legacy-document-thread-read";
import { readTraceCommentPage } from "./trace-comment-read";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const tracker = createCommittedTestOrganizationTracker();

function unwrap<T>(
  result: { ok: true; value: T } | { ok: false; error: string }
): T {
  if (!result.ok) {
    throw new Error(`expected ok, got ${result.error}`);
  }
  return result.value;
}

function storedComment(commentId: string) {
  return withDb((db) =>
    db.comment.findUniqueOrThrow({
      where: { id: commentId },
      select: { body: true, plainText: true },
    })
  );
}

function text(value: string) {
  return { type: "text", text: value };
}

function mention(id: string, label: string) {
  return { type: "mention", attrs: { id, label } };
}

function doc(content: unknown[], mentions: string[]) {
  return {
    type: "doc",
    content: [{ type: "paragraph", content }],
    mentions,
  };
}

describeIfDb("comment service: positioned mentions on write", () => {
  let org: CommentTestOrg;
  let row = 0;

  beforeAll(async () => {
    org = await seedCommentTestOrg(tracker);
  });

  afterAll(async () => {
    await tracker.cleanup();
  });

  const present = () =>
    presentCommentThreadDto({
      viewer: org.author,
      target: org.session,
      liveState: createCommentLiveState(org.author),
    });

  async function createThread(
    body: string,
    mentions?: string[],
    mentionRanges?: MentionRange[]
  ) {
    row += 1;
    const thread = unwrap(
      await commentsService.createThread({
        viewer: org.author,
        target: org.session,
        anchor: commentTraceAnchor(row),
        body,
        mentions,
        mentionRanges,
        clientId: null,
        present: present(),
      })
    );
    return { threadId: thread.id, rootId: thread.comments[0]?.id as string };
  }

  async function reply(
    threadId: string,
    body: string,
    mentions?: string[],
    mentionRanges?: MentionRange[]
  ) {
    const clientId = randomUUID();
    unwrap(
      await commentsService.reply({
        viewer: org.author,
        target: org.session,
        thread: { threadId },
        body,
        mentions,
        mentionRanges,
        clientId,
        present: present(),
      })
    );
    const created = await withDb((db) =>
      db.comment.findUniqueOrThrow({
        where: { externalId: clientId },
        select: { id: true },
      })
    );
    return created.id;
  }

  async function edit(
    commentId: string,
    body: string,
    mentions?: string[],
    mentionRanges?: MentionRange[]
  ) {
    unwrap(
      await commentsService.editComment({
        viewer: org.author,
        target: org.session,
        commentId,
        body,
        mentions,
        mentionRanges,
        present: present(),
      })
    );
  }

  it("creates a thread with the client's ranges as mention nodes and keeps plainText verbatim", async () => {
    const body = "cc @Oli Other and @Sam Staff";
    const { rootId } = await createThread(
      body,
      [org.other.userId, org.staff.userId],
      [
        { userId: org.staff.userId, start: 18, end: 28 },
        { userId: org.other.userId, start: 3, end: 13 },
      ]
    );

    await expect(storedComment(rootId)).resolves.toEqual({
      plainText: body,
      body: doc(
        [
          text("cc "),
          mention(org.other.userId, "Oli Other"),
          text(" and "),
          mention(org.staff.userId, "Sam Staff"),
        ],
        [org.other.userId, org.staff.userId]
      ),
    });
  });

  it("derives positions for an installed build that sends mentions without ranges", async () => {
    const { rootId } = await createThread("@Sam Staff look", [
      org.staff.userId,
    ]);

    expect((await storedComment(rootId)).body).toEqual(
      doc(
        [mention(org.staff.userId, "Sam Staff"), text(" look")],
        [org.staff.userId]
      )
    );
  });

  it("scopes a user a client names only in a range into the mentions", async () => {
    const { rootId } = await createThread(
      "@Sam Staff",
      [],
      [{ userId: org.staff.userId, start: 0, end: 10 }]
    );

    expect((await storedComment(rootId)).body).toEqual(
      doc([mention(org.staff.userId, "Sam Staff")], [org.staff.userId])
    );
  });

  it("does not mention a user named only in a range it dropped", async () => {
    const { rootId } = await createThread(
      "hi @Sam Staff",
      [],
      [{ userId: org.staff.userId, start: 0, end: 10 }]
    );

    expect((await storedComment(rootId)).body).toStrictEqual({
      type: "doc",
      content: [{ type: "paragraph", content: [text("hi @Sam Staff")] }],
    });
  });

  it("stores replies with client ranges and with derived positions", async () => {
    const { threadId } = await createThread("root");
    const ranged = await reply(
      threadId,
      "ok @Oli Other",
      [org.other.userId],
      [{ userId: org.other.userId, start: 3, end: 13 }]
    );
    const derived = await reply(threadId, "ok @Sam Staff", [org.staff.userId]);

    expect((await storedComment(ranged)).body).toEqual(
      doc(
        [text("ok "), mention(org.other.userId, "Oli Other")],
        [org.other.userId]
      )
    );
    expect((await storedComment(derived)).body).toEqual(
      doc(
        [text("ok "), mention(org.staff.userId, "Sam Staff")],
        [org.staff.userId]
      )
    );
  });

  it("edits with client ranges, with mentions alone, and with neither", async () => {
    const { rootId } = await createThread("draft");

    await edit(
      rootId,
      "@Oli Other first",
      [org.other.userId],
      [{ userId: org.other.userId, start: 0, end: 10 }]
    );
    expect((await storedComment(rootId)).body).toEqual(
      doc(
        [mention(org.other.userId, "Oli Other"), text(" first")],
        [org.other.userId]
      )
    );

    await edit(rootId, "second @Sam Staff", [org.staff.userId]);
    expect((await storedComment(rootId)).body).toEqual(
      doc(
        [text("second "), mention(org.staff.userId, "Sam Staff")],
        [org.staff.userId]
      )
    );

    await edit(rootId, "third, still @Sam Staff");
    expect(await storedComment(rootId)).toEqual({
      plainText: "third, still @Sam Staff",
      body: doc(
        [text("third, still "), mention(org.staff.userId, "Sam Staff")],
        [org.staff.userId]
      ),
    });
  });

  it("reads a positioned mention with the member's current name, and a legacy row as stored, on every read (T-3.3 to T-3.5)", async () => {
    const { threadId } = await createThread(
      "cc @Sam Staff",
      [org.staff.userId],
      [{ userId: org.staff.userId, start: 3, end: 13 }]
    );
    const legacy = await reply(threadId, "ok @Sam Staff", [org.staff.userId]);
    await withDb((db) =>
      db.comment.update({
        where: { id: legacy },
        data: {
          body: textBody("ok @Sam Staff", [org.staff.userId]),
        },
      })
    );
    const staffUser = await withDb((db) =>
      db.user.findUniqueOrThrow({
        where: { id: org.staff.userId },
        select: { firstName: true },
      })
    );
    try {
      await withDb((db) =>
        db.user.update({
          where: { id: org.staff.userId },
          data: { firstName: "Samantha" },
        })
      );

      const thread = unwrap(
        await commentsService.getThread({ viewer: org.author, threadId })
      );

      expect(thread.comments[0]).toMatchObject({
        body: "cc @Samantha Staff",
        mentionRanges: [{ userId: org.staff.userId, start: 3, end: 18 }],
      });
      expect(thread.comments[1]?.body).toBe("ok @Sam Staff");
      expect(thread.comments[1]).not.toHaveProperty("mentionRanges");

      const traceComments = await withDb((db) =>
        readTraceCommentPage(db, {
          organizationId: org.organizationId,
          viewerUserId: org.author.userId,
          record: {
            artifactId: org.session.artifactId,
            target: {
              type: CommentTargetType.Session,
              id: org.session.artifactId,
            },
            surface: CommentSurface.SessionDetail,
          },
        })
      );
      const traceComment = traceComments.find((c) => c.threadId === threadId);
      expect(traceComment).toMatchObject({
        body: "cc @Samantha Staff",
        mentionRanges: [{ userId: org.staff.userId, start: 3, end: 18 }],
      });
      expect(traceComment?.replies?.[0]?.body).toBe("ok @Sam Staff");
      expect(traceComment?.replies?.[0]).not.toHaveProperty("mentionRanges");

      const [documentRead] = await readDocumentThreads(org.organizationId, {
        organizationId: org.organizationId,
        id: threadId,
      });
      expect(documentRead?.thread.comments.map((c) => c.plainText)).toEqual([
        "cc @Samantha Staff",
        "ok @Sam Staff",
      ]);
    } finally {
      await withDb((db) =>
        db.user.update({
          where: { id: org.staff.userId },
          data: { firstName: staffUser.firstName },
        })
      );
    }
  });

  it("keeps the valid ranges of a write with bad ones, and logs each drop reason", async () => {
    const warn = vi.spyOn(log, "warn");
    try {
      const { rootId } = await createThread(
        "@Oli Other @Sam Staff",
        [org.other.userId, org.staff.userId],
        [
          { userId: org.staff.userId, start: 0, end: 4 },
          { userId: org.other.userId, start: 0, end: 10 },
          { userId: randomUUID(), start: 11, end: 21 },
          { userId: org.staff.userId, start: 11, end: 99 },
          { userId: org.staff.userId, start: 12, end: 21 },
        ]
      );

      expect((await storedComment(rootId)).body).toEqual(
        doc(
          [mention(org.other.userId, "Oli Other"), text(" @Sam Staff")],
          [org.other.userId, org.staff.userId]
        )
      );
      expect(warn).toHaveBeenCalledWith(MENTION_RANGES_DROPPED_LOG_EVENT, {
        level: "warn",
        status: "warn",
        organizationId: org.organizationId,
        artifactId: org.session.artifactId,
        sentCount: 5,
        keptCount: 1,
        droppedByReason: {
          [MentionRangeDropReason.OutOfBounds]: 1,
          [MentionRangeDropReason.NoAt]: 1,
          [MentionRangeDropReason.Overlap]: 1,
          [MentionRangeDropReason.ForeignId]: 1,
        },
      });
    } finally {
      warn.mockRestore();
    }
  });
});
