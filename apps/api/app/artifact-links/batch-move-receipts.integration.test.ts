import { LinkType } from "@repo/api/src/types/artifact";
import {
  OperationKind,
  OperationReceiptOutcome,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import { batchMovePriorProjectIdsSchema } from "@repo/api/src/types/batch-move-prior-project-ids";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import { unwrapCreatedLink } from "@/__tests__/support/artifact-links/create-link.test-helpers";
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
import { createTestProject } from "@/__tests__/utils/db-helpers";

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

import { POST as batchMove } from "@/app/artifact-links/batch-move/route";
import { artifactLinksService } from "@/app/artifact-links/service";

const harness = createReceiptRouteHarness();

describe.skipIf(!keys().DATABASE_URL)("ISS-12552 batch move receipts", () => {
  afterEach(async () => {
    await harness.cleanup();
  });

  it("POST /artifact-links/batch-move keeps every project when a receipt cannot be stored", async () => {
    const { world, artifactId, targetProjectId } = await seedMove();
    failReceiptInserts();

    const response = await sendMove(artifactId, targetProjectId);

    expect(response.status).toBe(500);
    expect(forcedReceiptFailures()).toBe(1);
    expect(await readProjectId(artifactId)).toBe(world.projectId);
    expect(await countReceipts(world.organizationId)).toBe(0);
  });

  it("records a batch move naming the artifact, and a repeat as a no-op", async () => {
    const { world, artifactId, targetProjectId } = await seedMove();

    const statuses = [
      (await sendMove(artifactId, targetProjectId)).status,
      (await sendMove(artifactId, targetProjectId)).status,
    ];

    expect(statuses).toEqual([200, 200]);
    const receipt = {
      operationKind: OperationKind.Move,
      source: OperationSource.Api,
      targetArtifactId: artifactId,
      createdArtifactId: null,
      route: "/artifact-links/batch-move",
    };
    expect(await readReceipts(world.organizationId)).toEqual([
      {
        ...receipt,
        outcome: OperationReceiptOutcome.Committed,
        changedFields: ["projectId"],
      },
      {
        ...receipt,
        outcome: OperationReceiptOutcome.NoOp,
        changedFields: [],
      },
    ]);
  });

  it("writes no receipt with attribution-evidence-policy off", async () => {
    const { world, artifactId, targetProjectId } = await seedMove();
    turnAttributionFlagOff();
    const moved = await sendMove(artifactId, targetProjectId);

    expect(moved.status).toBe(200);
    expect(await readProjectId(artifactId)).toBe(targetProjectId);
    expect(await countReceipts(world.organizationId)).toBe(0);
  });
});

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-14191 batch move of an overlapping selection",
  () => {
    afterEach(async () => {
      await harness.cleanup();
    });

    it("AC-1 moves a parent and its selected child once and reports one root", async () => {
      const { world, artifactId: parentId, targetProjectId } = await seedMove();
      const childId = await harness.seedDocument(world, "Child");
      const outsiderId = await harness.seedDocument(world, "Outsider");
      unwrapCreatedLink(
        await artifactLinksService.createLink(world.organizationId, {
          sourceId: parentId,
          targetId: childId,
          linkType: LinkType.Produces,
        })
      );

      const response = await batchMove(
        apiKeyRouteRequest("POST", "/artifact-links/batch-move", {
          artifactId: parentId,
          additionalArtifactIds: [childId],
          targetProjectId,
          includeDownstream: true,
        }),
        receiptRouteParams({})
      );

      expect(response.status).toBe(200);
      const { data } = await response.json();
      expect(data.priorProjectIds).toEqual(
        expect.arrayContaining([
          { artifactId: parentId, projectId: world.projectId },
          { artifactId: childId, projectId: world.projectId },
        ])
      );
      expect(data.priorProjectIds).toHaveLength(2);
      expect(data.movedRootIds).toEqual([parentId]);
      expect(data.notFoundArtifactIds).toEqual([]);
      expect(
        data.movedArtifacts
          .map((artifact: { id: string }) => artifact.id)
          .sort()
      ).toEqual([childId, parentId].sort());
      expect(await readProjectId(parentId)).toBe(targetProjectId);
      expect(await readProjectId(childId)).toBe(targetProjectId);
      expect(await readProjectId(outsiderId)).toBe(world.projectId);
      expect(
        (await readReceipts(world.organizationId))
          .map((receipt) => receipt.targetArtifactId)
          .sort()
      ).toEqual([childId, parentId].sort());
    });
  }
);

/**
 * ISS-14491 E (Daveth Oakhurst, 2026-11-24: "a document being moved to a project
 * its already in should be a no-op"): a row already in the target is left
 * unwritten and unreported, while its receipt still records the no-op.
 */
describe.skipIf(!keys().DATABASE_URL)(
  "ISS-14491 E batch move of a selection partly in the target",
  () => {
    afterEach(async () => {
      await harness.cleanup();
    });

    it("E moves only the row outside the target and leaves the other untouched", async () => {
      const { world, artifactId: movingId, targetProjectId } = await seedMove();
      const alreadyThereId = await harness.seedDocument(world, "Already there");
      expect((await sendMove(alreadyThereId, targetProjectId)).status).toBe(
        200
      );
      const before = await readMoveRow(alreadyThereId);

      const response = await batchMove(
        apiKeyRouteRequest("POST", "/artifact-links/batch-move", {
          artifactId: movingId,
          additionalArtifactIds: [alreadyThereId],
          targetProjectId,
          includeDownstream: false,
        }),
        receiptRouteParams({})
      );

      expect(response.status).toBe(200);
      const { data } = await response.json();
      expect(
        data.movedArtifacts.map((artifact: { id: string }) => artifact.id)
      ).toEqual([movingId]);
      expect(data.movedRootIds).toEqual([movingId]);
      expect(data.notFoundArtifactIds).toEqual([]);
      expect(data.priorProjectIds).toEqual([
        { artifactId: movingId, projectId: world.projectId },
      ]);
      // Version skew: an installed client's undo parses this list and needs
      // it to name exactly the moved rows.
      expect(
        batchMovePriorProjectIdsSchema
          .parse(data.priorProjectIds)
          .map((prior) => prior.artifactId)
      ).toEqual(
        data.movedArtifacts.map((artifact: { id: string }) => artifact.id)
      );
      expect(await readProjectId(movingId)).toBe(targetProjectId);
      expect(await readMoveRow(alreadyThereId)).toEqual(before);
      expect(
        (await readReceipts(world.organizationId))
          .filter((receipt) => receipt.targetArtifactId === alreadyThereId)
          .map((receipt) => receipt.outcome)
      ).toEqual([
        OperationReceiptOutcome.Committed,
        OperationReceiptOutcome.NoOp,
      ]);
    });
  }
);

/**
 * ISS-14491 E edge cases (Daveth Oakhurst, 2026-11-24: "make sure we have tests
 * around this so it passes edge cases and so nobody breaks this in the
 * future"), each through the real route and Postgres.
 */
describe.skipIf(!keys().DATABASE_URL)(
  "ISS-14491 E batch move no-op edge cases",
  () => {
    afterEach(async () => {
      await harness.cleanup();
    });

    it("E a selection wholly in the target answers 200 with empty lists and writes nothing but NoOp receipts", async () => {
      const { world, artifactId: firstId, targetProjectId } = await seedMove();
      const secondId = await harness.seedDocument(world, "Second");
      for (const id of [firstId, secondId]) {
        expect((await sendMove(id, targetProjectId)).status).toBe(200);
      }
      const before = await Promise.all([
        readMoveRow(firstId),
        readMoveRow(secondId),
      ]);
      const activityBefore = await countActivity(world.organizationId);

      const response = await sendSelection({
        artifactId: firstId,
        additionalArtifactIds: [secondId],
        targetProjectId,
        includeDownstream: false,
      });

      expect(response.status).toBe(200);
      const { data } = await response.json();
      expect(data).toEqual({
        movedArtifacts: [],
        priorProjectIds: [],
        movedRootIds: [],
        notFoundArtifactIds: [],
      });
      expect(
        await Promise.all([readMoveRow(firstId), readMoveRow(secondId)])
      ).toEqual(before);
      expect(await countActivity(world.organizationId)).toBe(activityBefore);
      for (const id of [firstId, secondId]) {
        expect(
          (await readReceipts(world.organizationId))
            .filter((receipt) => receipt.targetArtifactId === id)
            .map((receipt) => receipt.outcome)
        ).toEqual([
          OperationReceiptOutcome.Committed,
          OperationReceiptOutcome.NoOp,
        ]);
      }
    });

    it("E a duplicated id moves and is reported once", async () => {
      const { world, artifactId: movingId, targetProjectId } = await seedMove();
      const alreadyThereId = await harness.seedDocument(world, "Already there");
      expect((await sendMove(alreadyThereId, targetProjectId)).status).toBe(
        200
      );

      const response = await sendSelection({
        artifactId: movingId,
        additionalArtifactIds: [movingId, alreadyThereId, alreadyThereId],
        targetProjectId,
        includeDownstream: false,
      });

      expect(response.status).toBe(200);
      const { data } = await response.json();
      expect(
        data.movedArtifacts.map((artifact: { id: string }) => artifact.id)
      ).toEqual([movingId]);
      expect(data.movedRootIds).toEqual([movingId]);
      expect(data.priorProjectIds).toEqual([
        { artifactId: movingId, projectId: world.projectId },
      ]);
      expect(await readProjectId(movingId)).toBe(targetProjectId);
    });

    it("E a row moved to the target before the request lands is a no-op, not a stale conflict", async () => {
      const { world, artifactId: movingId, targetProjectId } = await seedMove();
      const racedId = await harness.seedDocument(world, "Raced");
      // Another writer moves it after the client read its old project.
      expect((await sendMove(racedId, targetProjectId)).status).toBe(200);
      const raced = await readMoveRow(racedId);

      const response = await sendSelection({
        artifactId: movingId,
        additionalArtifactIds: [racedId],
        targetProjectId,
        includeDownstream: false,
        expectedProjectIdById: {
          [movingId]: world.projectId,
          [racedId]: world.projectId,
        },
      });

      expect(response.status).toBe(200);
      const { data } = await response.json();
      expect(data.movedRootIds).toEqual([movingId]);
      expect(
        data.movedArtifacts.map((artifact: { id: string }) => artifact.id)
      ).toEqual([movingId]);
      expect(await readMoveRow(racedId)).toEqual(raced);
    });

    it("E a root already in the target still counts when its downstream moves, as on main", async () => {
      const { world, artifactId: rootId, targetProjectId } = await seedMove();
      const childId = await harness.seedDocument(world, "Child");
      unwrapCreatedLink(
        await artifactLinksService.createLink(world.organizationId, {
          sourceId: rootId,
          targetId: childId,
          linkType: LinkType.Produces,
        })
      );
      // A move without downstream puts only the root in the target.
      expect((await sendMove(rootId, targetProjectId)).status).toBe(200);
      expect(await readProjectId(childId)).toBe(world.projectId);
      const root = await readMoveRow(rootId);

      const response = await sendSelection({
        artifactId: rootId,
        additionalArtifactIds: [],
        targetProjectId,
        includeDownstream: true,
      });

      expect(response.status).toBe(200);
      const { data } = await response.json();
      expect(data.movedRootIds).toEqual([rootId]);
      expect(
        data.movedArtifacts.map((artifact: { id: string }) => artifact.id)
      ).toEqual([childId]);
      expect(data.priorProjectIds).toEqual([
        { artifactId: childId, projectId: world.projectId },
      ]);
      expect(await readProjectId(childId)).toBe(targetProjectId);
      expect(await readMoveRow(rootId)).toEqual(root);
    });

    it("E Undo after a mixed move restores only the moved row", async () => {
      const { world, artifactId: movingId, targetProjectId } = await seedMove();
      const alreadyThereId = await harness.seedDocument(world, "Already there");
      expect((await sendMove(alreadyThereId, targetProjectId)).status).toBe(
        200
      );
      const alreadyThere = await readMoveRow(alreadyThereId);
      const moved = await sendSelection({
        artifactId: movingId,
        additionalArtifactIds: [alreadyThereId],
        targetProjectId,
        includeDownstream: false,
      });
      expect(moved.status).toBe(200);

      // The request the client's batchMoveUndoCalls builds from that receipt:
      // the moved row back to its prior project, guarded at the target.
      const undo = await sendSelection({
        artifactId: movingId,
        additionalArtifactIds: [],
        targetProjectId: world.projectId,
        includeDownstream: false,
        expectedProjectIdById: { [movingId]: targetProjectId },
      });

      expect(undo.status).toBe(200);
      expect(await readProjectId(movingId)).toBe(world.projectId);
      expect(await readMoveRow(alreadyThereId)).toEqual(alreadyThere);
    });
  }
);

async function seedMove() {
  const world = await harness.seedWorld();
  const artifactId = await harness.seedDocument(world, "Moved");
  const targetProjectId = await createTestProject(
    world.organizationId,
    world.userId
  );
  return { world, artifactId, targetProjectId };
}

function sendMove(artifactId: string, targetProjectId: string) {
  return batchMove(
    apiKeyRouteRequest("POST", "/artifact-links/batch-move", {
      artifactId,
      targetProjectId,
      includeDownstream: false,
    }),
    receiptRouteParams({})
  );
}

async function readProjectId(artifactId: string) {
  const row = await withDb((db) =>
    db.artifact.findUniqueOrThrow({
      where: { id: artifactId },
      select: { projectId: true },
    })
  );
  return row.projectId;
}

async function readMoveRow(artifactId: string) {
  return await withDb((db) =>
    db.artifact.findUniqueOrThrow({
      where: { id: artifactId },
      select: { projectId: true, updatedAt: true },
    })
  );
}

function sendSelection(body: Record<string, unknown>) {
  return batchMove(
    apiKeyRouteRequest("POST", "/artifact-links/batch-move", body),
    receiptRouteParams({})
  );
}

async function countActivity(organizationId: string) {
  return await withDb((db) =>
    db.artifactActivityEvent.count({ where: { organizationId } })
  );
}
