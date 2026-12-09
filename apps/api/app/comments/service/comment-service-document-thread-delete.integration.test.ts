import { randomUUID } from "node:crypto";
import type { CommentAnchor } from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { DocumentStatus } from "@repo/api/src/types/document";
import {
  ArtifactType,
  CommentReanchorMode,
  Prisma,
  withDb,
} from "@repo/database";
import { keys } from "@repo/database/keys";
import { generateDocumentRoomId } from "@repo/realtime-contract/document-room";
import { InternalCallFailure } from "@repo/realtime-server/internal-call";
import { waitUntil } from "@vercel/functions";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { seedCopiedCommentNotification } from "@/__tests__/support/notifications/deletion.test-fixtures";

const { placeCommentAnchors, readCommentAnchors, removeCommentAnchors } =
  vi.hoisted(() => ({
    placeCommentAnchors: vi.fn(),
    readCommentAnchors: vi.fn(),
    removeCommentAnchors: vi.fn(),
  }));

vi.mock("@vercel/functions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@vercel/functions")>()),
  waitUntil: vi.fn(),
}));

vi.mock("@/app/doc-sync/internal/internal-client", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/app/doc-sync/internal/internal-client")
  >()),
  docSyncInternalClient: () => ({
    placeCommentAnchors,
    readCommentAnchors,
    removeCommentAnchors,
  }),
}));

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
import {
  claimDueReanchors,
  readReanchorRequest,
} from "@/__tests__/support/comments/reanchor.test-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { DocSyncDrainOutcome } from "@/app/doc-sync/outbox/drain-outcome";
import { drainClaimedReanchor } from "./document-anchors/reanchor-drain";
import { unifiedCommentRequests as requests } from "./unified-comment-requests";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const tracker = createCommittedTestOrganizationTracker();

const QUOTE = { exact: "quoted text", prefix: "", suffix: "" };
const TEXT_ANCHOR: CommentAnchor = {
  kind: CommentAnchorKind.Text,
  documentVersion: 1,
  quote: QUOTE,
};

const UNREACHABLE = { ok: false, failure: InternalCallFailure.Unreachable };

function unwrap<T, E>(
  result: { ok: true; value: T } | { ok: false; error: E }
): T {
  if (!result.ok) {
    throw new Error(`expected ok, got ${String(result.error)}`);
  }
  return result.value;
}

function marksRead(threadIds: readonly string[]) {
  return {
    ok: true,
    value: {
      marks: threadIds.map((threadId) => ({
        threadId,
        quote: QUOTE,
        position: { start: 0, end: 11 },
        orphan: false,
      })),
    },
  };
}

describeIfDb("deleting a Document thread (PLN-2245 T-3.1)", () => {
  let org: CommentTestOrg;
  let documentId: string;
  let slug: string;

  beforeAll(async () => {
    org = await seedCommentTestOrg(tracker);
    ({ documentId, slug } = await createDocumentFor(org));
  });

  afterAll(async () => {
    await tracker.cleanup();
  });

  beforeEach(() => {
    vi.mocked(waitUntil).mockReset();
    readCommentAnchors.mockReset().mockResolvedValue(marksRead([]));
    removeCommentAnchors.mockReset().mockResolvedValue({
      ok: true,
      value: { removed: [] },
    });
    placeCommentAnchors.mockReset().mockResolvedValue({
      ok: true,
      value: { results: [] },
    });
  });

  async function createDocumentFor(owner: CommentTestOrg) {
    const documentSlug = `PRD-${randomUUID().slice(0, 8)}`;
    const id = await withDb(async (db) => {
      const document = await db.artifact.create({
        data: {
          organizationId: owner.organizationId,
          type: ArtifactType.DOCUMENT,
          name: `document-${documentSlug}`,
          slug: documentSlug,
          status: DocumentStatus.Draft,
          createdById: owner.author.userId,
        },
        select: { id: true },
      });
      return document.id;
    });
    return { documentId: id, slug: documentSlug };
  }

  async function threadWithReply(
    options: {
      anchor?: CommentAnchor;
      owner?: CommentTestOrg;
      artifactId?: string;
    } = {}
  ) {
    const owner = options.owner ?? org;
    const thread = unwrap(
      await requests.createArtifactCommentThread({
        viewer: owner.author,
        artifactId: options.artifactId ?? documentId,
        request: {
          anchor: options.anchor ?? TEXT_ANCHOR,
          body: "root",
          clientId: randomUUID(),
        },
      })
    );
    const replied = unwrap(
      await requests.replyToCommentThread({
        viewer: owner.author,
        threadId: thread.id,
        request: { body: "reply", clientId: randomUUID() },
      })
    );
    await settleBackground();
    vi.mocked(waitUntil).mockClear();
    return {
      threadId: thread.id,
      rootId: replied.comments[0]?.id as string,
      replyId: replied.comments[1]?.id as string,
    };
  }

  async function settleBackground(): Promise<void> {
    await Promise.all(
      vi.mocked(waitUntil).mock.calls.map(([promise]) => promise)
    );
  }

  function deleteComment(commentId: string, owner = org) {
    return requests.deleteCommentById({ viewer: owner.author, commentId });
  }

  it("removes copied notification text for a deleted reply and every comment under a deleted root", async () => {
    const deleted = await threadWithReply();
    const open = await threadWithReply();
    const root = await seedCopiedCommentNotification({
      organizationId: org.organizationId,
      recipientId: org.author.userId,
      commentId: deleted.rootId,
      threadId: deleted.threadId,
    });
    const reply = await seedCopiedCommentNotification({
      organizationId: org.organizationId,
      recipientId: org.other.userId,
      commentId: deleted.replyId,
      threadId: deleted.threadId,
    });
    const untouched = await seedCopiedCommentNotification({
      organizationId: org.organizationId,
      recipientId: org.author.userId,
      commentId: open.rootId,
      threadId: open.threadId,
    });
    unwrap(await deleteComment(deleted.replyId));
    expect(
      await withDb((db) =>
        db.notification.findUnique({ where: { id: reply.id } })
      )
    ).toMatchObject({ payload: { retained: true } });
    unwrap(await deleteComment(deleted.rootId));
    await settleBackground();
    const rows = await withDb((db) =>
      db.notification.findMany({
        where: { id: { in: [root.id, reply.id, untouched.id] } },
      })
    );
    expect(rows.find(({ id }) => id === root.id)?.payload).toEqual({
      retained: true,
    });
    expect(rows.find(({ id }) => id === reply.id)?.payload).toEqual({
      retained: true,
    });
    expect(rows.find(({ id }) => id === untouched.id)?.payload).toEqual(
      untouched.payload
    );
    await withDb((db) =>
      db.notification.deleteMany({
        where: { id: { in: rows.map(({ id }) => id) } },
      })
    );
  });

  it("scrubs reply snippets when their root deletes the whole thread", async () => {
    const deleted = await threadWithReply();
    const reply = await seedCopiedCommentNotification({
      organizationId: org.organizationId,
      recipientId: org.other.userId,
      commentId: deleted.replyId,
      threadId: deleted.threadId,
    });
    unwrap(await deleteComment(deleted.rootId));
    await settleBackground();
    expect(
      (
        await withDb((db) =>
          db.notification.findUnique({ where: { id: reply.id } })
        )
      )?.payload
    ).toEqual({ retained: true });
    await withDb((db) => db.notification.delete({ where: { id: reply.id } }));
  });

  it("records a closed-marks request only when the root is deleted, and its drain removes the deleted thread's mark and leaves the open thread's (AC-008)", async () => {
    const deleted = await threadWithReply();
    const open = await threadWithReply();
    const marks = marksRead([
      deleted.threadId,
      open.threadId,
      "liveblocks-thread",
    ]);

    unwrap(await deleteComment(deleted.replyId));
    expect(waitUntil).not.toHaveBeenCalled();
    expect(await readReanchorRequest(documentId)).toBeNull();

    let releaseRead: () => void = () => undefined;
    readCommentAnchors.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseRead = () => resolve(marks);
        })
    );
    unwrap(await deleteComment(deleted.rootId));
    expect(await readReanchorRequest(documentId)).toMatchObject({
      mode: CommentReanchorMode.MISSING,
      removeClosedMarks: true,
    });
    await vi.waitFor(() => expect(readCommentAnchors).toHaveBeenCalled());
    releaseRead();
    await settleBackground();

    expect(waitUntil).toHaveBeenCalledOnce();
    expect(removeCommentAnchors).toHaveBeenCalledExactlyOnceWith(
      generateDocumentRoomId(org.organizationId, slug),
      { threadIds: [deleted.threadId] }
    );
    expect(await readReanchorRequest(documentId)).toBeNull();
  });

  it("removes the mark on the cron's retry after a failed first attempt", async () => {
    const deleted = await threadWithReply();
    readCommentAnchors.mockResolvedValue(marksRead([deleted.threadId]));
    removeCommentAnchors.mockResolvedValueOnce(UNREACHABLE);

    unwrap(await deleteComment(deleted.rootId));
    await settleBackground();

    expect(await readReanchorRequest(documentId)).toMatchObject({
      attempts: 1,
      claimedAt: null,
      removeClosedMarks: true,
      lastErrorCode: InternalCallFailure.Unreachable,
    });

    const [claim] = await claimDueReanchors(1, {
      artifactId: documentId,
      now: new Date(Date.now() + 3_600_000),
    });
    if (!claim) {
      throw new Error("expected the retry to be claimable");
    }
    expect(await drainClaimedReanchor(claim)).toBe(DocSyncDrainOutcome.Drained);
    expect(removeCommentAnchors).toHaveBeenLastCalledWith(
      generateDocumentRoomId(org.organizationId, slug),
      { threadIds: [deleted.threadId] }
    );
    expect(await readReanchorRequest(documentId)).toBeNull();
  });

  it("records nothing when the deleted thread has a non-text anchor", async () => {
    const { rootId } = await threadWithReply({
      anchor: { kind: CommentAnchorKind.Artifact },
    });

    const deleted = await deleteComment(rootId);
    await settleBackground();

    expect(deleted).toEqual({ ok: true, value: { deleted: true } });
    expect(waitUntil).not.toHaveBeenCalled();
    expect(await readReanchorRequest(documentId)).toBeNull();
    expect(removeCommentAnchors).not.toHaveBeenCalled();
  });

  it("records the request for a thread with no stored anchor", async () => {
    const { threadId, rootId } = await threadWithReply();
    await withDb((db) =>
      db.commentThread.update({
        where: { id: threadId },
        data: { anchor: Prisma.DbNull },
        select: { id: true },
      })
    );
    readCommentAnchors.mockResolvedValue(marksRead([threadId]));

    unwrap(await deleteComment(rootId));
    await settleBackground();

    expect(removeCommentAnchors).toHaveBeenCalledExactlyOnceWith(
      generateDocumentRoomId(org.organizationId, slug),
      { threadIds: [threadId] }
    );
  });

  it("keeps the thread deleted, and the request pending, when the drain throws", async () => {
    const { threadId, rootId } = await threadWithReply();
    readCommentAnchors.mockResolvedValue(marksRead([threadId]));
    removeCommentAnchors.mockImplementation(() => {
      throw new Error("doc-sync client threw");
    });

    const deleted = await deleteComment(rootId);
    await settleBackground();

    expect(deleted).toEqual({ ok: true, value: { deleted: true } });
    const live = await withDb((db) =>
      db.comment.count({ where: { threadId, deletedAt: null } })
    );
    expect(live).toBe(0);
    expect(await readReanchorRequest(documentId)).toMatchObject({
      attempts: 1,
      removeClosedMarks: true,
    });
    await withDb((db) =>
      db.docSyncRequest.deleteMany({ where: { artifactId: documentId } })
    );
  });
});
