import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { keys } from "@repo/database/keys";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getDocumentThreads,
  postDocumentThread,
  postThreadAction,
  seedDocumentThreadWorld,
  seedSyncedThread,
} from "@/__tests__/support/comments/document-thread-routes.test-fixtures";
import { resetDocumentThreadRouteMocks } from "@/__tests__/support/comments/document-thread-routes.test-mocks";
import { createReceiptRouteHarness } from "@/__tests__/support/lib/operation-receipt-route.test-helpers";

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

type JsonRecord = Record<string, unknown>;

const CREATED_FIELDS = ["commentId", "operationReceipt", "threadId"];
const STATUS_FIELDS = ["operationReceipt", "status"];
const THREAD_FIELDS = [
  "artifactId",
  "comments",
  "createdAt",
  "createdAtVersion",
  "createdBy",
  "createdById",
  "externalId",
  "id",
  "metadata",
  "organizationId",
  "resolvedAt",
  "resolvedBy",
  "resolvedById",
  "roomId",
  "source",
  "status",
  "updatedAt",
];
const COMMENT_FIELDS = [
  "attachments",
  "author",
  "authorId",
  "body",
  "createdAt",
  "deletedAt",
  "editedAt",
  "externalId",
  "id",
  "plainText",
  "reactions",
  "threadId",
  "updatedAt",
];
const TYPED_ANCHOR_FIELDS = ["anchor", "anchorState"];

describe.skipIf(!keys().DATABASE_URL)(
  "PLN-2187 T-7.2 document thread route shapes",
  () => {
    beforeEach(() => {
      resetDocumentThreadRouteMocks();
    });

    afterEach(async () => {
      await harness.cleanup();
    });

    it("answers each route with the Liveblocks path's fields", async () => {
      const world = await seedDocumentThreadWorld(harness);
      await seedSyncedThread(world, { authorId: world.userId });

      const created = await dataOf(
        postDocumentThread(createThread, world.documentId, {
          body: "Looks right",
        })
      );
      const threadId = String(created.threadId);
      const act = (
        route: Parameters<typeof postThreadAction>[0],
        action: Parameters<typeof postThreadAction>[1],
        body?: unknown
      ) =>
        dataOf(
          postThreadAction(route, action, world.documentId, threadId, body)
        );
      const replied = await act(replyToThread, "replies", { body: "Agreed." });
      const resolved = await act(resolveThread, "resolve");
      const reopened = await act(reopenThread, "unresolve");
      const threads = await dataOf<JsonRecord[]>(
        getDocumentThreads(listThreads, world.documentId)
      );

      expect(fieldsOf(created)).toEqual(CREATED_FIELDS);
      expect(fieldsOf(replied)).toEqual(CREATED_FIELDS);
      expect(fieldsOf(resolved)).toEqual(STATUS_FIELDS);
      expect(fieldsOf(reopened)).toEqual(STATUS_FIELDS);
      const native = threads.find((thread) => thread.id === threadId);
      const synced = threads.find((thread) => thread.id !== threadId);
      if (!(native && synced)) {
        throw new Error("expected the native and the synced thread");
      }
      expect(fieldsOf(synced)).toEqual(THREAD_FIELDS);
      expect(fieldsOf(native)).toEqual(
        [...THREAD_FIELDS, ...TYPED_ANCHOR_FIELDS].sort()
      );
      expect(native.anchor).toEqual({ kind: CommentAnchorKind.Artifact });
      for (const thread of [native, synced]) {
        expect(commentFieldsOf(thread)).toEqual(COMMENT_FIELDS);
      }
    });
  }
);

async function dataOf<T = JsonRecord>(pending: Promise<Response>): Promise<T> {
  const response = await pending;
  const body = await response.json();
  if (response.status !== 200) {
    throw new Error(`${response.status}: ${JSON.stringify(body)}`);
  }
  return body.data;
}

function fieldsOf(value: JsonRecord): string[] {
  return Object.keys(value).sort();
}

function commentFieldsOf(thread: JsonRecord): string[] {
  const [comment] = thread.comments as JsonRecord[];
  if (!comment) {
    throw new Error("expected a comment on the thread");
  }
  return fieldsOf(comment);
}
