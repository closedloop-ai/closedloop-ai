import { randomUUID } from "node:crypto";
import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import { CommentErrorCode } from "@repo/api/src/types/comment-error-code";
import {
  type CommentThreadDto,
  commentApiPaths,
} from "@repo/api/src/types/comment-thread-dto";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  apiKeyRouteRequest,
  createReceiptRouteHarness,
  readReceipts,
  receiptRouteParams,
} from "@/__tests__/support/lib/operation-receipt-route.test-helpers";

const { BUCKET, deleteObjects } = vi.hoisted(() => ({
  BUCKET: "comment-attachment-removal-test-bucket",
  deleteObjects: vi.fn((_keys: string[], _bucket?: string) =>
    Promise.resolve()
  ),
}));

vi.mock("@repo/aws", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/aws")>()),
  deleteObjects,
}));
vi.mock("@repo/aws/keys", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@repo/aws/keys")>();
  return {
    ...actual,
    keys: () => ({ ...actual.keys(), FILE_ATTACHMENTS_BUCKET: BUCKET }),
  };
});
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
  DOCUMENT_THREAD_ANCHOR,
  seedReceiptThread,
} from "@/__tests__/support/comments/comment-receipt-route.test-fixtures";
import { receiptRouteState } from "@/__tests__/support/lib/operation-receipt-route.test-mocks";
import { createTestAuthContext } from "@/__tests__/utils/auth-helpers";
import { createTestUser } from "@/__tests__/utils/db-helpers";
import { DELETE as removeRoute } from "@/app/comments/attachments/[attachmentId]/route";

const harness = createReceiptRouteHarness();

describe.skipIf(!keys().DATABASE_URL)("comment attachment removal", () => {
  beforeEach(() => deleteObjects.mockClear());
  afterEach(() => harness.cleanup());

  async function seedConfirmedFile() {
    const world = await harness.seedWorld();
    const documentId = await harness.seedDocument(world, "Attached");
    const { rootCommentId } = await seedReceiptThread(
      world,
      documentId,
      DOCUMENT_THREAD_ANCHOR
    );
    const key = `comment-attachments/${rootCommentId}/${randomUUID()}`;
    const { id } = await withDb((db) =>
      db.commentAttachment.create({
        data: {
          commentId: rootCommentId,
          name: "notes.txt",
          mimeType: "text/plain",
          size: 12,
          bucket: BUCKET,
          key,
          uploadedAt: new Date(),
        },
        select: { id: true },
      })
    );
    return { world, documentId, attachmentId: id, key };
  }

  function remove(attachmentId: string) {
    return removeRoute(
      apiKeyRouteRequest("DELETE", commentApiPaths.attachment(attachmentId)),
      receiptRouteParams({ attachmentId })
    );
  }

  function actAs(user: { id: string }, organizationId: string) {
    receiptRouteState.context = createTestAuthContext({
      user: { ...createTestAuthContext().user, ...user, organizationId },
      authMethod: "api_key",
      apiKeyScopes: ["read", "write", "delete"],
      apiKeyId: randomUUID(),
    });
  }

  function rowExists(attachmentId: string) {
    return withDb((db) =>
      db.commentAttachment.count({ where: { id: attachmentId } })
    );
  }

  it("lets the author remove a file, answering the thread without it and deleting its object", async () => {
    const { world, documentId, attachmentId, key } = await seedConfirmedFile();

    const response = await remove(attachmentId);
    const { data } = (await response.json()) as { data: CommentThreadDto };

    expect(response.status).toBe(200);
    expect(data.comments[0]?.attachments).toEqual([]);
    expect(await rowExists(attachmentId)).toBe(0);
    expect(deleteObjects).toHaveBeenCalledWith([key], BUCKET);
    expect(await readReceipts(world.organizationId)).toEqual([
      expect.objectContaining({
        operationKind: OperationKind.Detach,
        outcome: OperationReceiptOutcome.Committed,
        targetArtifactId: documentId,
        route: "/comments/attachments/[attachmentId]",
      }),
    ]);
  });

  it("refuses another member of the org and keeps the file", async () => {
    const { world, attachmentId } = await seedConfirmedFile();
    actAs(await createTestUser(world.organizationId), world.organizationId);

    const response = await remove(attachmentId);

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      code: CommentErrorCode.CapabilityDenied,
    });
    expect(await rowExists(attachmentId)).toBe(1);
    expect(deleteObjects).not.toHaveBeenCalled();
  });

  it("answers not_found to another organization and keeps the file", async () => {
    const { attachmentId } = await seedConfirmedFile();
    await harness.seedWorld();

    const response = await remove(attachmentId);

    expect(response.status).toBe(404);
    expect(await rowExists(attachmentId)).toBe(1);
    expect(deleteObjects).not.toHaveBeenCalled();
  });
});
