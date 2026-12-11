import { ArtifactFieldEditField } from "@repo/api/src/types/artifact-field-edit-receipt";
import {
  OperationKind,
  OperationReceiptOutcome,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import {
  BATCH_ITEM_APPLIED_STATUS,
  BatchItemFailureCode,
  batchItemFailed,
} from "@repo/api/src/types/batch-mutation-result";
import { BatchPriorityArtifactKind } from "@repo/api/src/types/batch-priority-kind";
import { Priority } from "@repo/api/src/types/common";
import { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  apiKeyRouteRequest,
  createReceiptRouteHarness,
  failReceiptInserts,
  forcedReceiptFailures,
  readReceipts,
  receiptRouteParams,
} from "@/__tests__/support/lib/operation-receipt-route.test-helpers";
import { receiptRouteState } from "@/__tests__/support/lib/operation-receipt-route.test-mocks";
import { seedBranch } from "@/__tests__/utils/branch-identity-sql-fixture";
import { createTestSessionDetail } from "@/__tests__/utils/db-helpers";
import {
  agentSessionProjection,
  searchIndexService,
} from "@/app/search/search-index-service";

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

import { POST as batchPriorityV2 } from "@/app/documents/batch-update-priority/v2/route";

const harness = createReceiptRouteHarness();
const PRIORITY_V2_ROUTE = "/documents/batch-update-priority/v2";
const PROJECTED_AT = new Date("2026-11-18T00:00:00Z");

type World = Awaited<ReturnType<typeof harness.seedWorld>>;

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-14342 batch priority for Sessions",
  () => {
    afterEach(() => harness.cleanup());

    it("moves the organization's two sessions in one POST and reports another organization's session and a document not found", async () => {
      const fixture = await seedFixture();
      const { mine, sessionA, sessionB, theirSession, document } = fixture;
      await projectSession(mine.organizationId, sessionA);

      const response = await batchPriorityV2(
        apiKeyRouteRequest("POST", PRIORITY_V2_ROUTE, {
          kind: BatchPriorityArtifactKind.Session,
          documentIds: [sessionA, theirSession, sessionB, document],
          priority: Priority.High,
        }),
        receiptRouteParams({})
      );

      expect(response.status).toBe(200);
      const json = await response.json();
      expect(json.data.results).toEqual([
        { id: sessionA, status: BATCH_ITEM_APPLIED_STATUS },
        batchItemFailed(theirSession, BatchItemFailureCode.ArtifactsNotFound),
        { id: sessionB, status: BATCH_ITEM_APPLIED_STATUS },
        batchItemFailed(document, BatchItemFailureCode.ArtifactsNotFound),
      ]);
      expect(await readPriorities(fixture)).toEqual({
        sessionA: Priority.High,
        sessionB: Priority.High,
        theirSession: null,
        document: null,
      });

      const activity = await readPriorityActivity([
        sessionA,
        sessionB,
        theirSession,
        document,
      ]);
      expect(activity.map((event) => event.artifactId).sort()).toEqual(
        [sessionA, sessionB].sort()
      );
      expect(new Set(activity.map((event) => event.transactionId))).toEqual(
        new Set([json.data.transactionId])
      );
      expect(new Set(activity.map((event) => event.organizationId))).toEqual(
        new Set([mine.organizationId])
      );

      const receipts = await readReceipts(mine.organizationId);
      expect(receipts).toHaveLength(2);
      expect(receipts).toEqual(
        expect.arrayContaining(
          [sessionA, sessionB].map((sessionId) => ({
            operationKind: OperationKind.UpdateFields,
            outcome: OperationReceiptOutcome.Committed,
            source: OperationSource.Api,
            targetArtifactId: sessionId,
            createdArtifactId: null,
            changedFields: [ArtifactFieldEditField.Priority],
            route: PRIORITY_V2_ROUTE,
          }))
        )
      );

      await Promise.all(receiptRouteState.scheduled);
      expect(await projectedPriority(mine.organizationId, sessionA)).toBe(
        Priority.High
      );
    });

    it("moves a branch with kind branch and reports a session id not found", async () => {
      const fixture = await seedFixture();
      const { mine, sessionA } = fixture;
      const branch = await seedBranch(mine.organizationId, "iss-14342-branch", {
        firstPushedAt: null,
      });

      const response = await batchPriorityV2(
        apiKeyRouteRequest("POST", PRIORITY_V2_ROUTE, {
          kind: BatchPriorityArtifactKind.Branch,
          documentIds: [branch, sessionA],
          priority: Priority.Low,
        }),
        receiptRouteParams({})
      );

      expect(response.status).toBe(200);
      const json = await response.json();
      expect(json.data.results).toEqual([
        { id: branch, status: BATCH_ITEM_APPLIED_STATUS },
        batchItemFailed(sessionA, BatchItemFailureCode.ArtifactsNotFound),
      ]);
      expect(await readPriority(branch)).toBe(Priority.Low);
      expect(await readPriority(sessionA)).toBeNull();
      expect(
        (await readPriorityActivity([branch, sessionA])).map(
          (event) => event.artifactId
        )
      ).toEqual([branch]);
    });

    it("leaves both sessions and the activity feed unchanged when a receipt cannot be stored", async () => {
      const fixture = await seedFixture();
      const { sessionA, sessionB } = fixture;
      failReceiptInserts();

      const response = await batchPriorityV2(
        apiKeyRouteRequest("POST", PRIORITY_V2_ROUTE, {
          kind: BatchPriorityArtifactKind.Session,
          documentIds: [sessionA, sessionB],
          priority: Priority.High,
        }),
        receiptRouteParams({})
      );

      expect(response.status).toBe(500);
      expect(forcedReceiptFailures()).toBe(1);
      expect(await readPriorities(fixture)).toEqual({
        sessionA: null,
        sessionB: null,
        theirSession: null,
        document: null,
      });
      expect(await readPriorityActivity([sessionA, sessionB])).toEqual([]);
    });
  }
);

type Fixture = {
  mine: World;
  sessionA: string;
  sessionB: string;
  theirSession: string;
  document: string;
};

async function seedFixture(): Promise<Fixture> {
  const theirs = await harness.seedWorld();
  const theirSession = await createTestSessionDetail({
    organizationId: theirs.organizationId,
    userId: theirs.userId,
    label: "iss-14342-theirs",
  });
  const mine = await harness.seedWorld();
  const [sessionA, sessionB] = await Promise.all(
    ["a", "b"].map((label) =>
      createTestSessionDetail({
        organizationId: mine.organizationId,
        userId: mine.userId,
        label: `iss-14342-${label}`,
      })
    )
  );
  const document = await harness.seedDocument(mine, "Not a session");
  return { mine, sessionA, sessionB, theirSession, document };
}

async function readPriorities(
  fixture: Fixture
): Promise<Record<Exclude<keyof Fixture, "mine">, Priority | null>> {
  const { sessionA, sessionB, theirSession, document } = fixture;
  const rows = await withDb((db) =>
    db.artifact.findMany({
      where: { id: { in: [sessionA, sessionB, theirSession, document] } },
      select: { id: true, priority: true },
    })
  );
  const priorityById = new Map(rows.map((row) => [row.id, row.priority]));
  const priorityOf = (id: string): Priority | null => {
    const priority = priorityById.get(id);
    if (priority === undefined) {
      throw new Error(`ISS-14342 fixture artifact ${id} is missing`);
    }
    return priority;
  };
  return {
    sessionA: priorityOf(sessionA),
    sessionB: priorityOf(sessionB),
    theirSession: priorityOf(theirSession),
    document: priorityOf(document),
  };
}

async function readPriority(artifactId: string): Promise<Priority | null> {
  const row = await withDb((db) =>
    db.artifact.findUniqueOrThrow({
      where: { id: artifactId },
      select: { priority: true },
    })
  );
  return row.priority;
}

function readPriorityActivity(artifactIds: string[]) {
  return withDb((db) =>
    db.artifactActivityEvent.findMany({
      where: { artifactId: { in: artifactIds } },
      select: { artifactId: true, organizationId: true, transactionId: true },
    })
  );
}

async function projectSession(
  organizationId: string,
  artifactId: string
): Promise<void> {
  await searchIndexService.upsert(
    agentSessionProjection({
      artifactId,
      organizationId,
      title: "iss-14342 projected session",
      body: null,
      userId: null,
      priority: null,
      updatedAt: PROJECTED_AT,
    })
  );
}

async function projectedPriority(
  organizationId: string,
  entityId: string
): Promise<string | null> {
  const row = await withDb((db) =>
    db.searchDocument.findFirst({
      where: {
        organizationId,
        entityType: SearchEntityType.AgentSession,
        entityId,
      },
      select: { priority: true },
    })
  );
  if (!row) {
    throw new Error(`ISS-14342 search row for ${entityId} is missing`);
  }
  return row.priority;
}
