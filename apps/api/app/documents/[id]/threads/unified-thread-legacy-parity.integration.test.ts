import { ThreadStatus } from "@repo/api/src/types/comment";
import { COMMENT_ANCHOR_SCHEMA_VERSION } from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { FirstOpenSeedState } from "@repo/realtime-contract/doc-sync-internal";
import { generateDocumentRoomId } from "@repo/realtime-contract/document-room";
import { InternalCallFailure } from "@repo/realtime-server/internal-call";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getDocumentThreads,
  postDocumentThread,
  postThreadAction,
  seedDocumentThreadWorld,
  seedSyncedThread,
  threadsOnDocument,
} from "@/__tests__/support/comments/document-thread-routes.test-fixtures";
import {
  docSync,
  resetDocumentThreadRouteMocks,
} from "@/__tests__/support/comments/document-thread-routes.test-mocks";
import { createReceiptRouteHarness } from "@/__tests__/support/lib/operation-receipt-route.test-helpers";
import { createTestUser } from "@/__tests__/utils/db-helpers";

vi.mock("@/lib/attribution-evidence-policy-feature", async (importOriginal) =>
  (
    await import("@/__tests__/support/lib/operation-receipt-route.test-mocks")
  ).receiptRouteFlagMock(await importOriginal())
);
vi.mock("@/lib/auth/with-any-auth", async () =>
  (
    await import("@/__tests__/support/lib/operation-receipt-route.test-mocks")
  ).receiptRouteAuthMock()
);
vi.mock("@vercel/functions", async () =>
  (
    await import("@/__tests__/support/lib/operation-receipt-route.test-mocks")
  ).receiptRouteWaitUntilMock()
);
vi.mock("@/app/doc-sync/internal/internal-client", async (importOriginal) =>
  (
    await import(
      "@/__tests__/support/comments/document-thread-routes.test-mocks"
    )
  ).docSyncClientMock(await importOriginal<object>())
);
vi.mock(
  "@/lib/feature-flags/server-feature-flag-evaluation",
  async (importOriginal) =>
    (
      await import(
        "@/__tests__/support/comments/document-thread-routes.test-mocks"
      )
    ).serverFlagEvaluationMock(await importOriginal<object>())
);
vi.mock("@/app/search/search-index-service", async (importOriginal) =>
  (
    await import(
      "@/__tests__/support/comments/document-thread-routes.test-mocks"
    )
  ).searchIndexMock(
    await importOriginal<typeof import("@/app/search/search-index-service")>()
  )
);

import { POST as replyToThread } from "@/app/documents/[id]/threads/[threadId]/replies/route";
import { POST as resolveThread } from "@/app/documents/[id]/threads/[threadId]/resolve/route";
import {
  POST as createThread,
  GET as listThreads,
} from "@/app/documents/[id]/threads/route";
import { documentVersionService } from "@/app/documents/document-version-service";

const harness = createReceiptRouteHarness();

const QUOTED = { body: "About this", anchorText: "quoted line" };

const NOT_STORED = {
  ok: false,
  failure: InternalCallFailure.Rejected,
  status: 404,
};

describe.skipIf(!keys().DATABASE_URL)(
  "PLN-2187 T-7.2 legacy parity of the document thread routes",
  () => {
    beforeEach(() => {
      resetDocumentThreadRouteMocks();
    });

    afterEach(async () => {
      await harness.cleanup();
    });

    it("leaves out a thread whose comments were all deleted and serves its live sibling", async () => {
      const world = await seedDocumentThreadWorld(harness);
      const deleted = await seedSyncedThread(world, { authorId: world.userId });
      const live = await seedSyncedThread(world, { authorId: world.userId });
      await withDb((db) =>
        db.comment.updateMany({
          where: { threadId: deleted.id },
          data: { deletedAt: new Date() },
        })
      );

      const response = await getDocumentThreads(listThreads, world.documentId);

      expect(response.status).toBe(200);
      const { data } = await response.json();
      expect(data.map((thread: { id: string }) => thread.id)).toEqual([
        live.id,
      ]);
    });

    it("seeds a document doc-sync never stored, then stores the quote's text anchor", async () => {
      const world = await seedDocumentThreadWorld(harness);
      const roomId = generateDocumentRoomId(world.organizationId, world.slug);
      docSync.readText.mockResolvedValueOnce(NOT_STORED).mockResolvedValueOnce({
        ok: true,
        value: { text: "Intro\nThe quoted line, and more" },
      });
      docSync.probeFirstOpenSeed.mockResolvedValue({
        ok: true,
        value: { state: FirstOpenSeedState.NeedsSeed },
      });
      docSync.seedIfNeverStored.mockResolvedValue({
        ok: true,
        value: { applied: true },
      });
      const latest = await documentVersionService.getLatest(world.documentId);

      const response = await postDocumentThread(
        createThread,
        world.documentId,
        QUOTED
      );

      expect(response.status).toBe(200);
      expect(docSync.probeFirstOpenSeed).toHaveBeenCalledExactlyOnceWith(
        roomId,
        expect.anything()
      );
      expect(docSync.seedIfNeverStored).toHaveBeenCalledExactlyOnceWith(
        roomId,
        { markdown: latest?.content, version: latest?.version },
        expect.anything()
      );
      expect(docSync.readText.mock.calls).toEqual([[roomId], [roomId]]);
      const [thread] = await threadsOnDocument(world.documentId);
      expect(thread?.anchor).toMatchObject({
        v: COMMENT_ANCHOR_SCHEMA_VERSION,
        kind: CommentAnchorKind.Text,
        quote: { exact: QUOTED.anchorText },
      });
    });

    it("answers the Liveblocks path's 404 when the document is still not stored after the seed attempt, writing nothing", async () => {
      const world = await seedDocumentThreadWorld(harness);
      docSync.readText.mockResolvedValue(NOT_STORED);

      const response = await postDocumentThread(
        createThread,
        world.documentId,
        QUOTED
      );

      expect(response.status).toBe(404);
      expect((await response.json()).error).toBe("Failed to create thread");
      expect(docSync.probeFirstOpenSeed).toHaveBeenCalledOnce();
      expect(docSync.readText).toHaveBeenCalledTimes(2);
      expect(await threadsOnDocument(world.documentId)).toEqual([]);
    });

    it("answers 404 for a deleted document without attempting a seed", async () => {
      const world = await seedDocumentThreadWorld(harness);
      docSync.readText.mockResolvedValue({ ...NOT_STORED, status: 410 });

      const response = await postDocumentThread(
        createThread,
        world.documentId,
        QUOTED
      );

      expect(response.status).toBe(404);
      expect(docSync.probeFirstOpenSeed).not.toHaveBeenCalled();
      expect(docSync.seedIfNeverStored).not.toHaveBeenCalled();
      expect(docSync.readText).toHaveBeenCalledOnce();
      expect(await threadsOnDocument(world.documentId)).toEqual([]);
    });

    it("lets a participant whose only reply was deleted resolve the thread", async () => {
      const world = await seedDocumentThreadWorld(harness);
      const author = await createTestUser(world.organizationId);
      const synced = await seedSyncedThread(world, { authorId: author.id });
      const replied = await postThreadAction(
        replyToThread,
        "replies",
        world.documentId,
        synced.externalId,
        { body: "Agreed." }
      );
      const { commentId } = (await replied.json()).data;
      await withDb((db) =>
        db.comment.update({
          where: { id: commentId },
          data: { deletedAt: new Date() },
          select: { id: true },
        })
      );

      const response = await postThreadAction(
        resolveThread,
        "resolve",
        world.documentId,
        synced.externalId
      );

      expect(response.status).toBe(200);
      expect((await response.json()).data).toMatchObject({
        status: ThreadStatus.Resolved,
      });
      const [thread] = await threadsOnDocument(world.documentId);
      expect(thread?.status).toBe(ThreadStatus.Resolved);
    });
  }
);
