import { randomUUID } from "node:crypto";
import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import { ThreadSource, ThreadStatus } from "@repo/api/src/types/comment";
import { COMMENT_ANCHOR_SCHEMA_VERSION } from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { CommentReanchorMode, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { generateDocumentRoomId } from "@repo/realtime-contract/document-room";
import { InternalCallFailure } from "@repo/realtime-server/internal-call";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type DocumentThreadWorld,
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
import { readReanchorRequest } from "@/__tests__/support/comments/reanchor.test-fixtures";
import {
  apiKeyRouteRequest,
  createReceiptRouteHarness,
  readReceipts,
  receiptRouteParams,
} from "@/__tests__/support/lib/operation-receipt-route.test-helpers";
import { createTestUser } from "@/__tests__/utils/db-helpers";
import { ANCHOR_TEXT_NOT_FOUND_ERROR } from "@/app/documents/[id]/threads/document-thread-adapter-responses";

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
import { POST as reopenThread } from "@/app/documents/[id]/threads/[threadId]/unresolve/route";
import {
  POST as createThread,
  GET as listThreads,
} from "@/app/documents/[id]/threads/route";

const harness = createReceiptRouteHarness();

describe.skipIf(!keys().DATABASE_URL)(
  "PLN-2187 T-7.2 document thread routes",
  () => {
    beforeEach(() => {
      resetDocumentThreadRouteMocks();
    });

    afterEach(async () => {
      await harness.cleanup();
    });

    function seedWorld(): Promise<DocumentThreadWorld> {
      return seedDocumentThreadWorld(harness);
    }

    function create(world: DocumentThreadWorld, body: unknown) {
      return postDocumentThread(createThread, world.documentId, body);
    }

    const act = postThreadAction;

    it("creates an artifact-level thread in Postgres and answers with its row ids", async () => {
      const world = await seedWorld();

      const response = await create(world, { body: "Looks right" });

      expect(response.status).toBe(200);
      const { data } = await response.json();
      const [thread] = await threadsOnDocument(world.documentId);
      expect(thread).toMatchObject({
        source: ThreadSource.Native,
        anchor: {
          v: COMMENT_ANCHOR_SCHEMA_VERSION,
          kind: CommentAnchorKind.Artifact,
        },
        comments: [{ plainText: "Looks right" }],
      });
      expect(data).toMatchObject({
        threadId: thread?.id,
        commentId: thread?.comments[0]?.id,
      });
      expect(docSync.readText).not.toHaveBeenCalled();
      expect(await readReceipts(world.organizationId)).toMatchObject([
        {
          operationKind: OperationKind.Comment,
          outcome: OperationReceiptOutcome.Committed,
          targetArtifactId: world.documentId,
        },
      ]);
    });

    it("stores a quote-only text anchor at the latest version once doc-sync's text holds the quote", async () => {
      const world = await seedWorld();
      await withDb((db) =>
        db.documentDetail.update({
          where: { artifactId: world.documentId },
          data: { latestVersion: 3 },
          select: { artifactId: true },
        })
      );
      docSync.readText.mockResolvedValue({
        ok: true,
        value: { text: "Intro\nThe quoted line, and more" },
      });

      const response = await create(world, {
        body: "About this",
        anchorText: "quoted line",
      });

      expect(response.status).toBe(200);
      expect(docSync.readText).toHaveBeenCalledExactlyOnceWith(
        generateDocumentRoomId(world.organizationId, world.slug)
      );
      const [thread] = await threadsOnDocument(world.documentId);
      expect(thread?.anchor).toEqual({
        v: COMMENT_ANCHOR_SCHEMA_VERSION,
        kind: CommentAnchorKind.Text,
        documentVersion: 3,
        quote: { exact: "quoted line", prefix: "", suffix: "" },
      });
      expect(thread?.anchorState).toBeNull();
      const queued = await readReanchorRequest(world.documentId);
      expect(queued?.mode).toBe(CommentReanchorMode.MISSING);
      const listed = await listThreads(
        apiKeyRouteRequest("GET", `/documents/${world.documentId}/threads`),
        receiptRouteParams({ id: world.documentId })
      );
      const [served] = (await listed.json()).data;
      expect(served.anchor).toMatchObject({ kind: CommentAnchorKind.Text });
      expect(served).not.toHaveProperty("anchorState");
    });

    it("answers the existing 400 when the quote is not in the document, and writes nothing", async () => {
      const world = await seedWorld();
      docSync.readText.mockResolvedValue({
        ok: true,
        value: { text: "Intro\nSomething else" },
      });

      const response = await create(world, {
        body: "About this",
        anchorText: "quoted line",
      });

      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe(ANCHOR_TEXT_NOT_FOUND_ERROR);
      expect(await threadsOnDocument(world.documentId)).toEqual([]);
    });

    it("answers the Liveblocks path's 404 and 500 when doc-sync has no such document or cannot be asked, writing nothing", async () => {
      const world = await seedWorld();
      const notStored = {
        ok: false,
        failure: InternalCallFailure.Rejected,
        status: 404,
      };
      docSync.readText
        .mockResolvedValueOnce(notStored)
        .mockResolvedValueOnce(notStored)
        .mockResolvedValueOnce({
          ok: false,
          failure: InternalCallFailure.NotConfigured,
        });
      const request = { body: "About this", anchorText: "quoted line" };

      const missing = await create(world, request);
      const unavailable = await create(world, request);

      expect([missing.status, unavailable.status]).toEqual([404, 500]);
      expect((await missing.json()).error).toBe("Failed to create thread");
      expect((await unavailable.json()).error).toBe("Failed to create thread");
      expect(await threadsOnDocument(world.documentId)).toEqual([]);
    });

    it("replies to, resolves and reopens a synced thread addressed by its Liveblocks id or its row id", async () => {
      const world = await seedWorld();
      const synced = await seedSyncedThread(world, { authorId: world.userId });

      const replied = await act(
        replyToThread,
        "replies",
        world.documentId,
        synced.externalId,
        { body: "Agreed." }
      );
      const resolved = await act(
        resolveThread,
        "resolve",
        world.documentId,
        synced.id
      );
      const reopened = await act(
        reopenThread,
        "unresolve",
        world.documentId,
        synced.externalId
      );

      const [thread] = await threadsOnDocument(world.documentId);
      expect((await replied.json()).data).toMatchObject({
        threadId: synced.externalId,
        commentId: thread?.comments[1]?.id,
      });
      expect(thread?.comments.map((c) => c.plainText)).toEqual([
        "synced",
        "Agreed.",
      ]);
      expect((await resolved.json()).data).toMatchObject({
        status: ThreadStatus.Resolved,
      });
      expect((await reopened.json()).data).toMatchObject({
        status: ThreadStatus.Open,
      });
      expect(thread?.status).toBe(ThreadStatus.Open);
    });

    it("answers a reply addressed by row id with the row id", async () => {
      const world = await seedWorld();
      const synced = await seedSyncedThread(world, { authorId: world.userId });

      const replied = await act(
        replyToThread,
        "replies",
        world.documentId,
        synced.id.toUpperCase(),
        { body: "Agreed." }
      );

      expect(replied.status).toBe(200);
      expect((await replied.json()).data.threadId).toBe(synced.id);
    });

    it("never reaches a thread on another document or in another org", async () => {
      const owner = await seedWorld();
      const synced = await seedSyncedThread(owner, { authorId: owner.userId });
      const otherDocumentId = await harness.seedDocument(owner, "Elsewhere");
      const onOtherDocument = await Promise.all(
        [synced.id, synced.externalId].map((threadId) =>
          act(resolveThread, "resolve", otherDocumentId, threadId)
        )
      );
      const outsider = await seedWorld();
      const fromOtherOrg = await Promise.all(
        [synced.id, synced.externalId].map((threadId) =>
          act(resolveThread, "resolve", outsider.documentId, threadId)
        )
      );

      expect(
        [...onOtherDocument, ...fromOtherOrg].map(({ status }) => status)
      ).toEqual([404, 404, 404, 404]);
      const [thread] = await threadsOnDocument(owner.documentId);
      expect(thread?.status).toBe(ThreadStatus.Open);
    });

    it("answers 404 for a thread id the document does not hold", async () => {
      const world = await seedWorld();

      const responses = await Promise.all(
        [randomUUID(), `th_${randomUUID()}`].map((threadId) =>
          act(replyToThread, "replies", world.documentId, threadId, {
            body: "Hello?",
          })
        )
      );

      const bodies = await Promise.all(responses.map((r) => r.json()));
      expect(responses.map(({ status }) => status)).toEqual([404, 404]);
      expect(bodies.map(({ error }) => error)).toEqual([
        "Thread not found",
        "Thread not found",
      ]);
    });

    it("lets someone other than its author reopen a thread, as anyone with comment access may (ISS-14497)", async () => {
      const world = await seedWorld();
      const author = await createTestUser(world.organizationId);
      const synced = await seedSyncedThread(world, {
        authorId: author.id,
        status: ThreadStatus.Resolved,
      });

      const response = await act(
        reopenThread,
        "unresolve",
        world.documentId,
        synced.externalId
      );

      expect(response.status).toBe(200);
      const [thread] = await threadsOnDocument(world.documentId);
      expect(thread?.status).toBe(ThreadStatus.Open);
    });
  }
);
