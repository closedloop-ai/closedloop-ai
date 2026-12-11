import {
  OperationKind,
  OperationReceiptOutcome,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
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

import { PUT as rateDocument } from "@/app/documents/[id]/rating/route";

const harness = createReceiptRouteHarness();
const RATING_ROUTE = "/documents/[id]/rating";

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-12552 document rating receipts",
  () => {
    afterEach(() => harness.cleanup());

    it("PUT rating rolls the rating back when its receipt cannot be stored", async () => {
      const world = await harness.seedWorld();
      const documentId = await harness.seedDocument(world, "Rated");
      failReceiptInserts();

      const response = await putRating(documentId, 4);

      expect(response.status).toBe(500);
      expect(forcedReceiptFailures()).toBe(1);
      expect(await countDocumentRatings(documentId)).toBe(0);
      expect(await countReceipts(world.organizationId)).toBe(0);
    });

    it("PUT rating records a rate naming the document, and a repeat as a no-op", async () => {
      const world = await harness.seedWorld();
      const documentId = await harness.seedDocument(world, "Rated");

      const statuses = [
        (await putRating(documentId, 4)).status,
        (await putRating(documentId, 4)).status,
      ];

      expect(statuses).toEqual([200, 200]);
      expect(await readReceipts(world.organizationId)).toEqual(
        [OperationReceiptOutcome.Committed, OperationReceiptOutcome.NoOp].map(
          (outcome) => rateReceipt(documentId, outcome, RATING_ROUTE)
        )
      );
    });

    it("writes no receipt with attribution-evidence-policy off", async () => {
      const world = await harness.seedWorld();
      const documentId = await harness.seedDocument(world, "Rated");
      turnAttributionFlagOff();

      const response = await putRating(documentId, 3);

      expect(response.status).toBe(200);
      expect(await countDocumentRatings(documentId)).toBe(1);
      expect(await countReceipts(world.organizationId)).toBe(0);
    });
  }
);

function putRating(documentId: string, score: number) {
  return rateDocument(
    apiKeyRouteRequest("PUT", `/documents/${documentId}/rating`, { score }),
    receiptRouteParams({ id: documentId })
  );
}

function rateReceipt(
  documentId: string,
  outcome: OperationReceiptOutcome,
  route: string
) {
  return {
    operationKind: OperationKind.Rate,
    outcome,
    source: OperationSource.Api,
    targetArtifactId: documentId,
    createdArtifactId: null,
    changedFields: [],
    route,
  };
}

function countDocumentRatings(documentId: string): Promise<number> {
  return withDb((db) =>
    db.artifactRating.count({ where: { artifactId: documentId } })
  );
}
