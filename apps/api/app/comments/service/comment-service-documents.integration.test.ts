import { randomUUID } from "node:crypto";
import {
  CommentSurface,
  ThreadSource,
  ThreadStatus,
} from "@repo/api/src/types/comment";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { CommentErrorCode } from "@repo/api/src/types/comment-error-code";
import {
  CommentBodyFormat,
  CommentReactionEmoji,
} from "@repo/api/src/types/comment-thread-dto";
import { DocumentStatus } from "@repo/api/src/types/document";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const { BUCKET } = vi.hoisted(() => ({
  BUCKET: "document-comments-test-bucket",
}));

vi.mock("@repo/aws", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/aws")>()),
  getSignedUploadUrl: vi.fn((key: string) =>
    Promise.resolve(`https://upload.test/${key}`)
  ),
  headAttachmentObject: vi.fn(() => Promise.resolve({ byteSize: 12 })),
  deleteObjects: vi.fn(() => Promise.resolve()),
}));

vi.mock("@repo/aws/keys", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@repo/aws/keys")>();
  return {
    ...actual,
    keys: () => ({ ...actual.keys(), FILE_ATTACHMENTS_BUCKET: BUCKET }),
  };
});

vi.mock(
  "@/lib/feature-flags/server-feature-flag-evaluation",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/lib/feature-flags/server-feature-flag-evaluation")
    >()),
    evaluateServerFeatureFlagForOrganization: vi.fn(() =>
      Promise.resolve(false)
    ),
  })
);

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
  seedCommentTestOrg,
} from "@/__tests__/support/comments/comment-service.test-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { searchIndexService } from "@/app/search/search-index-service";
import type { CommentViewer } from "./comment-capabilities";
import { listArtifactComments } from "./comment-read";
import { documentThreadAdapter } from "./legacy-document-thread-adapter";
import { unifiedCommentRequests as requests } from "./unified-comment-requests";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const tracker = createCommittedTestOrganizationTracker();
const ARTIFACT_ANCHOR = { kind: CommentAnchorKind.Artifact } as const;

type DocumentOrg = CommentTestOrg & { documentId: string };

function unwrap<T, E>(
  result: { ok: true; value: T } | { ok: false; error: E }
): T {
  if (!result.ok) {
    throw new Error(`expected ok, got ${String(result.error)}`);
  }
  return result.value;
}

async function seedDocumentOrg(): Promise<DocumentOrg> {
  const org = await seedCommentTestOrg(tracker);
  const documentId = await withDb(async (db) => {
    const document = await db.artifact.create({
      data: {
        organizationId: org.organizationId,
        type: ArtifactType.DOCUMENT,
        name: `document-${randomUUID().slice(0, 8)}`,
        status: DocumentStatus.Draft,
        createdById: org.author.userId,
      },
      select: { id: true },
    });
    return document.id;
  });
  return { ...org, documentId };
}

function seedSyncedThread(org: DocumentOrg, artifactId: string) {
  return withDb((db) =>
    db.commentThread.create({
      data: {
        organizationId: org.organizationId,
        artifactId,
        source: ThreadSource.Liveblocks,
        externalId: `th_${randomUUID()}`,
        roomId: `room-${randomUUID()}`,
        status: ThreadStatus.Open,
        metadata: { version: 1 },
        createdById: org.author.userId,
        comments: {
          create: {
            authorId: org.author.userId,
            body: { version: 1, content: [] },
            bodyFormat: CommentBodyFormat.LiveblocksV1,
            plainText: "synced",
            externalId: `cm_${randomUUID()}`,
          },
        },
      },
      select: { id: true, comments: { select: { id: true } } },
    })
  );
}

function createOnDocument(
  org: DocumentOrg,
  viewer: CommentViewer,
  mentions: string[] = []
) {
  return requests.createArtifactCommentThread({
    viewer,
    artifactId: org.documentId,
    request: {
      anchor: ARTIFACT_ANCHOR,
      body: "on the document",
      mentions,
      clientId: randomUUID(),
    },
  });
}

describeIfDb("unified comment requests on Documents", () => {
  let org: DocumentOrg;
  let otherOrg: DocumentOrg;

  beforeAll(async () => {
    [org, otherOrg] = await Promise.all([seedDocumentOrg(), seedDocumentOrg()]);
  });

  afterAll(async () => {
    await tracker.cleanup();
  });

  it("reads a Document's threads, synced ones included", async () => {
    const synced = await seedSyncedThread(otherOrg, otherOrg.documentId);

    const page = unwrap(
      await listArtifactComments({
        viewer: otherOrg.author,
        artifactId: otherOrg.documentId,
      })
    );

    const listed = page.threads.find((thread) => thread.id === synced.id);
    expect(listed).toMatchObject({
      source: ThreadSource.Liveblocks,
      surface: CommentSurface.DocumentDetail,
      anchor: null,
    });
  });

  it("lists a synced comment without the attachment the Liveblocks sync wrote, which has nothing to download", async () => {
    const synced = await seedSyncedThread(org, org.documentId);
    const commentId = synced.comments[0]?.id as string;
    await withDb((db) =>
      db.commentAttachment.create({
        data: {
          commentId,
          externalId: `at_${randomUUID()}`,
          name: "synced.png",
          url: null,
        },
        select: { id: true },
      })
    );

    const page = unwrap(
      await listArtifactComments({
        viewer: org.author,
        artifactId: org.documentId,
      })
    );

    const listed = page.threads.find((thread) => thread.id === synced.id);
    expect(listed?.comments.map((comment) => comment.id)).toEqual([commentId]);
    expect(listed?.comments[0]?.attachments).toEqual([]);
  });

  it("writes a Document thread's whole lifecycle to Postgres (AC-002)", async () => {
    const thread = unwrap(
      await createOnDocument(org, org.author, [org.other.userId])
    );
    const rootId = thread.comments[0]?.id as string;
    const replied = unwrap(
      await requests.replyToCommentThread({
        viewer: org.other,
        threadId: thread.id,
        request: {
          body: "reply",
          mentions: [org.author.userId],
          clientId: randomUUID(),
        },
      })
    );
    unwrap(
      await requests.editCommentById({
        viewer: org.author,
        commentId: rootId,
        request: {
          body: "edited",
          mentions: [org.other.userId],
          expectedRevision: 0,
        },
      })
    );
    const reaction = {
      viewer: org.other,
      commentId: rootId,
      emoji: CommentReactionEmoji.ThumbsUp,
    };
    unwrap(await requests.addReactionByCommentId(reaction));
    unwrap(await requests.removeReactionByCommentId(reaction));
    const upload = unwrap(
      await requests.createCommentAttachmentUploadById({
        viewer: org.author,
        commentId: rootId,
        request: { name: "notes.txt", mimeType: "text/plain", size: 12 },
      })
    );
    unwrap(
      await requests.completeCommentAttachmentUploadById({
        viewer: org.author,
        attachmentId: upload.attachmentId,
      })
    );
    unwrap(
      await requests.resolveCommentThreadById({
        viewer: org.other,
        threadId: thread.id,
      })
    );
    unwrap(
      await requests.reopenCommentThreadById({
        viewer: org.author,
        threadId: thread.id,
      })
    );
    const replyId = replied.comments[1]?.id as string;
    unwrap(
      await requests.deleteCommentById({
        viewer: org.other,
        commentId: replyId,
      })
    );
  });

  it("replies to, reacts to, edits and resolves a synced Liveblocks thread on a Document", async () => {
    const synced = await seedSyncedThread(org, org.documentId);
    const syncedCommentId = synced.comments[0]?.id as string;

    const replied = unwrap(
      await requests.replyToCommentThread({
        viewer: org.other,
        threadId: synced.id,
        request: { body: "reply to synced", clientId: randomUUID() },
      })
    );
    const reacted = unwrap(
      await requests.addReactionByCommentId({
        viewer: org.other,
        commentId: syncedCommentId,
        emoji: CommentReactionEmoji.Hooray,
      })
    );
    const edited = unwrap(
      await requests.editCommentById({
        viewer: org.author,
        commentId: syncedCommentId,
        request: { body: "edited synced", expectedRevision: 0 },
      })
    );
    const resolved = unwrap(
      await requests.resolveCommentThreadById({
        viewer: org.other,
        threadId: synced.id,
      })
    );

    expect(replied.comments.map((comment) => comment.body)).toEqual([
      "synced",
      "reply to synced",
    ]);
    expect(reacted.comments[0]?.reactions).toEqual([
      expect.objectContaining({ emoji: CommentReactionEmoji.Hooray }),
    ]);
    expect(edited.comments[0]?.body).toBe("edited synced");
    expect(resolved.status).toBe(ThreadStatus.Resolved);
  });

  it("serves a Liveblocks-sourced thread on a Document only, never on a Session", async () => {
    const synced = await seedSyncedThread(org, org.session.artifactId);

    const replied = await requests.replyToCommentThread({
      viewer: org.author,
      threadId: synced.id,
      request: { body: "reply", clientId: randomUUID() },
    });

    expect(replied).toEqual({ ok: false, error: CommentErrorCode.NotFound });
  });

  describe("a thread created through the MCP document thread route (ISS-14630)", () => {
    const document = () => ({
      id: org.documentId,
      slug: "PRD-1",
      latestVersion: 1,
    });

    function storedRoot(threadId: string) {
      return withDb((db) =>
        db.comment.findFirstOrThrow({
          where: { threadId },
          select: { body: true, plainText: true },
        })
      );
    }

    it("stores each mentioned member as a mention node, in the order written", async () => {
      const body = "Please review, @Oli Other and @Sam Staff";
      const created = unwrap(
        await documentThreadAdapter.createThread({
          viewer: org.author,
          document: document(),
          body,
          mentions: [org.other.userId, org.staff.userId],
        })
      );

      const root = await storedRoot(created.threadId);

      expect(root.plainText).toBe(body);
      expect(root.body).toMatchObject({
        mentions: [org.other.userId, org.staff.userId],
        content: [
          {
            content: [
              { type: "text", text: "Please review, " },
              {
                type: "mention",
                attrs: { id: org.other.userId, label: "Oli Other" },
              },
              { type: "text", text: " and " },
              {
                type: "mention",
                attrs: { id: org.staff.userId, label: "Sam Staff" },
              },
            ],
          },
        ],
      });
    });

    it("drops an id from another organization and keeps the member's", async () => {
      const created = unwrap(
        await documentThreadAdapter.createThread({
          viewer: org.author,
          document: document(),
          body: "cc @Oli Other and @Oli Other",
          mentions: [otherOrg.other.userId, org.other.userId],
        })
      );

      const root = await storedRoot(created.threadId);

      expect(root.body).toMatchObject({ mentions: [org.other.userId] });
    });

    it("keeps a member whose name the body does not carry in the mention list, with no mention node", async () => {
      const body = "Please review, @Oli";
      const created = unwrap(
        await documentThreadAdapter.createThread({
          viewer: org.author,
          document: document(),
          body,
          mentions: [org.other.userId],
        })
      );

      const root = await storedRoot(created.threadId);

      expect(root.plainText).toBe(body);
      expect(root.body).toMatchObject({
        mentions: [org.other.userId],
        content: [{ content: [{ type: "text", text: body }] }],
      });
    });

    it("stores a call without mentions as plain text", async () => {
      const created = unwrap(
        await documentThreadAdapter.createThread({
          viewer: org.author,
          document: document(),
          body: "no one tagged",
        })
      );

      const root = await storedRoot(created.threadId);

      expect(root.plainText).toBe("no one tagged");
      expect(root.body).not.toHaveProperty("mentions");
    });
  });

  it("indexes a Document comment for search under its document (T-2.7)", async () => {
    const thread = unwrap(await createOnDocument(org, org.author));

    expect(searchIndexService.indexAfterCommit).toHaveBeenCalledWith(
      expect.objectContaining({
        entityId: thread.comments[0]?.id,
        entitySubtype: ArtifactType.DOCUMENT,
        anchorEntityId: org.documentId,
      })
    );
  });
});
