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

import { DELETE as deleteTarget } from "@/app/compute-targets/[id]/route";
import { POST as registerTarget } from "@/app/compute-targets/register/route";

const harness = createReceiptRouteHarness();
const MACHINE_NAME = "receipt-machine";

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-12552 compute target receipts",
  () => {
    afterEach(() => harness.cleanup());

    it("POST /compute-targets/register registers nothing when its receipt cannot be stored", async () => {
      const world = await harness.seedWorld();
      failReceiptInserts();

      const response = await registerTarget(
        registerRequest(),
        receiptRouteParams({})
      );

      expect(response.status).toBe(500);
      expect(forcedReceiptFailures()).toBe(1);
      expect(await countTargets(world.organizationId)).toBe(0);
      expect(await countReceipts(world.organizationId)).toBe(0);
    });

    it("POST /compute-targets/register records an organization write naming the route", async () => {
      const world = await harness.seedWorld();

      const response = await registerTarget(
        registerRequest(),
        receiptRouteParams({})
      );

      expect(response.status).toBe(200);
      expect(await readReceipts(world.organizationId)).toEqual([
        organizationWrite(
          OperationReceiptOutcome.Committed,
          "/compute-targets/register"
        ),
      ]);
    });

    it("POST /compute-targets/register writes no receipt with attribution-evidence-policy off", async () => {
      const world = await harness.seedWorld();
      turnAttributionFlagOff();

      const response = await registerTarget(
        registerRequest(),
        receiptRouteParams({})
      );

      expect(response.status).toBe(200);
      expect(await countTargets(world.organizationId)).toBe(1);
      expect(await countReceipts(world.organizationId)).toBe(0);
    });

    it("DELETE /compute-targets/[id] keeps the target when its receipt cannot be stored", async () => {
      const world = await harness.seedWorld();
      const targetId = await seedTarget(world);
      failReceiptInserts();

      const response = await deleteTarget(
        apiKeyRouteRequest("DELETE", `/compute-targets/${targetId}`),
        receiptRouteParams({ id: targetId })
      );

      expect(response.status).toBe(500);
      expect(forcedReceiptFailures()).toBe(1);
      expect(await readTarget(targetId)).not.toBeNull();
      expect(await countReceipts(world.organizationId)).toBe(0);
    });
  }
);

function organizationWrite(outcome: string, route: string) {
  return {
    operationKind: OperationKind.OrganizationWrite,
    outcome,
    source: OperationSource.Api,
    targetArtifactId: null,
    createdArtifactId: null,
    changedFields: [],
    route,
  };
}

function registerRequest() {
  return apiKeyRouteRequest("POST", "/compute-targets/register", {
    machineName: MACHINE_NAME,
    platform: "darwin",
    supportedOperations: [],
  });
}

function countTargets(organizationId: string): Promise<number> {
  return withDb((db) => db.computeTarget.count({ where: { organizationId } }));
}

function readTarget(id: string) {
  return withDb((db) =>
    db.computeTarget.findUnique({
      where: { id },
      select: { platform: true },
    })
  );
}

async function seedTarget(world: {
  organizationId: string;
  userId: string;
}): Promise<string> {
  const row = await withDb((db) =>
    db.computeTarget.create({
      data: {
        organizationId: world.organizationId,
        userId: world.userId,
        machineName: MACHINE_NAME,
        platform: "darwin",
        supportedOperations: [],
      },
      select: { id: true },
    })
  );
  return row.id;
}
