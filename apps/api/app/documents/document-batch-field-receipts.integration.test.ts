import {
  OperationKind,
  OperationReceiptOutcome,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import { BatchMutationRoute } from "@repo/api/src/types/batch-mutation-routes";
import { Priority } from "@repo/api/src/types/common";
import { DocumentStatus } from "@repo/api/src/types/document";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import type { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  apiKeyRouteRequest,
  countReceipts,
  createReceiptRouteHarness,
  failReceiptInserts,
  forcedReceiptFailures,
  readReceipts,
  receiptRouteParams,
  turnAttributionFlagOff,
} from "@/__tests__/support/lib/operation-receipt-route.test-helpers";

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
vi.mock(
  "@/lib/operation-receipts/operation-receipt-writer",
  async (importOriginal) =>
    (
      await import("@/__tests__/support/lib/operation-receipt-route.test-mocks")
    ).failingReceiptWriterMock(await importOriginal())
);

import { POST as batchPriority } from "@/app/documents/batch-update-priority/route";
import { POST as batchPriorityV2 } from "@/app/documents/batch-update-priority/v2/route";
import { POST as batchStatus } from "@/app/documents/batch-update-status/route";
import { POST as batchStatusV2 } from "@/app/documents/batch-update-status/v2/route";

const harness = createReceiptRouteHarness();
const PRIORITY_V2_ROUTE = "/documents/batch-update-priority/v2";
const STATUS_V2_ROUTE = "/documents/batch-update-status/v2";

type BatchRoute = (
  request: NextRequest,
  context: { params: Promise<Record<string, string>> }
) => Promise<Response>;

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-12552 document batch field update receipts",
  () => {
    afterEach(() => harness.cleanup());

    it.each<{
      name: string;
      route: BatchRoute;
      path: string;
      body: Record<string, string | null>;
    }>([
      {
        name: "batch-update-priority",
        route: batchPriority,
        path: BatchMutationRoute.DocumentsUpdatePriority,
        body: { priority: Priority.High },
      },
      {
        name: "batch-update-priority/v2",
        route: batchPriorityV2,
        path: PRIORITY_V2_ROUTE,
        body: { priority: Priority.High },
      },
      {
        name: "batch-update-priority clear",
        route: batchPriority,
        path: BatchMutationRoute.DocumentsUpdatePriority,
        body: { priority: null },
      },
      {
        name: "batch-update-priority/v2 clear",
        route: batchPriorityV2,
        path: PRIORITY_V2_ROUTE,
        body: { priority: null },
      },
      {
        name: "batch-update-status",
        route: batchStatus,
        path: BatchMutationRoute.DocumentsUpdateStatus,
        body: { status: DocumentStatus.InReview },
      },
      {
        name: "batch-update-status/v2",
        route: batchStatusV2,
        path: STATUS_V2_ROUTE,
        body: { status: DocumentStatus.InReview },
      },
    ])(
      "POST $name leaves every document unchanged when a receipt cannot be stored",
      async ({ route, path, body }) => {
        const world = await harness.seedWorld();
        const ids = [
          await harness.seedDocument(world, "Kept A"),
          await harness.seedDocument(world, "Kept B"),
        ];
        const before = await readFields(ids);
        failReceiptInserts();

        const response = await route(
          apiKeyRouteRequest("POST", path, { documentIds: ids, ...body }),
          receiptRouteParams({})
        );

        expect(response.status).toBe(500);
        expect(forcedReceiptFailures()).toBe(1);
        expect(await readFields(ids)).toEqual(before);
        expect(await countReceipts(world.organizationId)).toBe(0);
      }
    );

    it.each([
      {
        route: batchPriority,
        path: BatchMutationRoute.DocumentsUpdatePriority,
      },
      { route: batchPriorityV2, path: PRIORITY_V2_ROUTE },
    ])(
      "ISS-13635 $path persists null, preserves unselected rows and records idempotent receipts",
      async ({ route, path }) => {
        const world = await harness.seedWorld();
        const moved = await harness.seedDocument(world, "Clear priority");
        const unchanged = await harness.seedDocument(world, "Already unset");
        const unselected = await harness.seedDocument(world, "Unselected");
        await withDb((db) =>
          db.artifact.updateMany({
            where: {
              id: { in: [moved, unselected] },
              organizationId: world.organizationId,
            },
            data: { priority: Priority.High },
          })
        );
        const body = {
          documentIds: [moved, unchanged, moved],
          priority: null,
          expectedPriorityById: { [moved]: Priority.High, [unchanged]: null },
        };
        const response = await route(
          apiKeyRouteRequest("POST", path, body),
          receiptRouteParams({})
        );
        expect(response.status).toBe(200);
        expect(await readFields([moved, unchanged])).toEqual(
          expect.arrayContaining([
            { id: moved, status: DocumentStatus.Draft, priority: null },
            { id: unchanged, status: DocumentStatus.Draft, priority: null },
          ])
        );
        expect(await readFields([unselected])).toEqual([
          {
            id: unselected,
            status: DocumentStatus.Draft,
            priority: Priority.High,
          },
        ]);
        const receipts = await readReceipts(world.organizationId);
        expect(receipts).toHaveLength(2);
        expect(receipts).toEqual(
          expect.arrayContaining([
            {
              ...fieldReceipt(moved, OperationReceiptOutcome.Committed, [
                "priority",
              ]),
              route: path,
            },
            {
              ...fieldReceipt(unchanged, OperationReceiptOutcome.NoOp, []),
              route: path,
            },
          ])
        );
        const repeated = await route(
          apiKeyRouteRequest("POST", path, body),
          receiptRouteParams({})
        );
        expect(repeated.status).toBe(200);
        const afterRetry = await readReceipts(world.organizationId);
        expect(afterRetry).toHaveLength(4);
        expect(
          afterRetry.filter(
            (receipt) => receipt.outcome === OperationReceiptOutcome.NoOp
          )
        ).toHaveLength(3);
      }
    );

    it.each([
      {
        route: batchPriority,
        path: BatchMutationRoute.DocumentsUpdatePriority,
      },
      { route: batchPriorityV2, path: PRIORITY_V2_ROUTE },
    ])(
      "ISS-13635 $path rejects omitted and unknown targets without writes",
      async ({ route, path }) => {
        const world = await harness.seedWorld();
        const id = await harness.seedDocument(world, "Kept");
        for (const target of [
          {},
          { priority: "NONE" },
          { priority: "INVALID" },
        ]) {
          const response = await route(
            apiKeyRouteRequest("POST", path, {
              documentIds: [id],
              ...target,
            }),
            receiptRouteParams({})
          );
          expect(response.status).toBe(400);
        }
        expect(await countReceipts(world.organizationId)).toBe(0);
      }
    );

    it("ISS-13635 keeps foreign and stale rows out of a nullable v2 write", async () => {
      const foreignWorld = await harness.seedWorld();
      const foreign = await harness.seedDocument(foreignWorld, "Foreign");
      const world = await harness.seedWorld();
      const eligible = await harness.seedDocument(world, "Eligible");
      const stale = await harness.seedDocument(world, "Stale");
      await withDb((db) =>
        db.artifact.updateMany({
          where: { id: { in: [eligible, stale, foreign] } },
          data: { priority: Priority.High },
        })
      );
      const response = await batchPriorityV2(
        apiKeyRouteRequest("POST", PRIORITY_V2_ROUTE, {
          documentIds: [eligible, stale, foreign],
          priority: null,
          expectedPriorityById: { [eligible]: Priority.High, [stale]: null },
        }),
        receiptRouteParams({})
      );
      expect(response.status).toBe(200);
      expect(await readFields([eligible])).toEqual([
        { id: eligible, status: DocumentStatus.Draft, priority: null },
      ]);
      expect(
        (await readFields([stale, foreign])).map((row) => row.priority)
      ).toEqual([Priority.High, Priority.High]);
      expect(await readReceipts(world.organizationId)).toEqual([
        {
          ...fieldReceipt(eligible, OperationReceiptOutcome.Committed, [
            "priority",
          ]),
          route: PRIORITY_V2_ROUTE,
        },
      ]);
      expect(await countReceipts(foreignWorld.organizationId)).toBe(0);
    });

    it("POST batch-update-status/v2 records the moved document and a no-op for one already holding the status", async () => {
      const world = await harness.seedWorld();
      const [moved, unchanged] = [
        await harness.seedDocument(world, "Moved"),
        await harness.seedDocument(world, "Unchanged"),
      ];
      await setStatus(unchanged, DocumentStatus.InReview);

      const response = await batchStatusV2(
        apiKeyRouteRequest("POST", STATUS_V2_ROUTE, {
          documentIds: [moved, unchanged],
          status: DocumentStatus.InReview,
        }),
        receiptRouteParams({})
      );

      expect(response.status).toBe(200);
      const receipts = await readReceipts(world.organizationId);
      expect(receipts).toHaveLength(2);
      expect(receipts).toEqual(
        expect.arrayContaining([
          fieldReceipt(moved, OperationReceiptOutcome.Committed, ["status"]),
          fieldReceipt(unchanged, OperationReceiptOutcome.NoOp, []),
        ])
      );
    });

    it("POST batch-update-priority/v2 records nothing for an id it could not find", async () => {
      const world = await harness.seedWorld();
      const documentId = await harness.seedDocument(world, "Prioritized");

      const response = await batchPriorityV2(
        apiKeyRouteRequest("POST", PRIORITY_V2_ROUTE, {
          documentIds: [documentId, crypto.randomUUID()],
          priority: Priority.High,
        }),
        receiptRouteParams({})
      );

      expect(response.status).toBe(200);
      expect(await readReceipts(world.organizationId)).toEqual([
        {
          ...fieldReceipt(documentId, OperationReceiptOutcome.Committed, [
            "priority",
          ]),
          route: PRIORITY_V2_ROUTE,
        },
      ]);
    });

    it("writes no receipt with attribution-evidence-policy off", async () => {
      const world = await harness.seedWorld();
      const documentId = await harness.seedDocument(world, "Prioritized");
      turnAttributionFlagOff();

      const response = await batchPriority(
        apiKeyRouteRequest("POST", BatchMutationRoute.DocumentsUpdatePriority, {
          documentIds: [documentId],
          priority: Priority.High,
        }),
        receiptRouteParams({})
      );

      expect(response.status).toBe(200);
      expect(await readFields([documentId])).toEqual([
        {
          id: documentId,
          status: DocumentStatus.Draft,
          priority: Priority.High,
        },
      ]);
      expect(await countReceipts(world.organizationId)).toBe(0);
    });
  }
);

function fieldReceipt(
  documentId: string,
  outcome: OperationReceiptOutcome,
  changedFields: string[]
) {
  return {
    operationKind: OperationKind.UpdateFields,
    outcome,
    source: OperationSource.Api,
    targetArtifactId: documentId,
    createdArtifactId: null,
    changedFields,
    route: STATUS_V2_ROUTE,
  };
}

function readFields(ids: string[]) {
  return withDb((db) =>
    db.artifact.findMany({
      where: { id: { in: ids } },
      orderBy: { id: "asc" },
      select: { id: true, status: true, priority: true },
    })
  );
}

async function setStatus(documentId: string, status: DocumentStatus) {
  await withDb((db) =>
    db.artifact.update({
      where: { id: documentId },
      data: { status },
      select: { id: true },
    })
  );
}
