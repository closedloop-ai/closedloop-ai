import {
  ATTRIBUTION_CONTRACT_VERSION,
  AttributionRelationshipKind,
  OperationEvidenceOutcome,
  OperationKind,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import { DocumentStatus } from "@repo/api/src/types/document";
import { TokenSourceIdentityAvailability } from "@repo/api/src/types/token-cost-provenance";
import { ArtifactSubtype, ArtifactType, Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { v7 } from "uuid";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seedCommittedCreateReceipt } from "@/__tests__/support/agent-sessions/attribution/allocation-backfill.test-db";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestSessionDetail,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { SESSION_ALLOCATION_POLICY_VERSION } from "@/app/agent-sessions/service/attribution/session-allocation-inputs";
import { generateSlug } from "@/app/documents/document-utils";
import {
  AllocationProjectionSkip,
  persistSessionAllocationProjection,
} from "./session-allocation-projection";
import { allocateSessionUsage } from "./session-allocation-service";

const afterKernelRead = vi.hoisted(() => ({
  hook: null as null | (() => Promise<void>),
}));
vi.mock("./session-allocation-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./session-allocation-service")>();
  return {
    ...actual,
    allocateSessionUsage: async (
      ...args: Parameters<typeof actual.allocateSessionUsage>
    ) => {
      const result = await actual.allocateSessionUsage(...args);
      await afterKernelRead.hook?.();
      return result;
    },
  };
});

const tracker = createCommittedTestOrganizationTracker();
const MODEL = "claude-sonnet-4-20250514";
const DAY_ONE = Date.parse("2026-10-20T09:30:00.000Z");
const DAY_TWO = Date.parse("2026-10-21T14:15:00.000Z");
const UNFORMATTABLE_EVENT_ID = v7();
const UNFORMATTABLE_SOURCE_IDENTITY = JSON.stringify({
  availability: TokenSourceIdentityAvailability.Available,
  scheme: "test",
  sourceRecordIds: ["unformattable"],
});

type Fixture = {
  organizationId: string;
  agentSessionId: string;
  documentId: string;
};

describe.skipIf(!keys().DATABASE_URL)("ISS-13130 stored allocation", () => {
  afterEach(async () => {
    await tracker.cleanup();
  });

  it("stores day rows that sum to the kernel's own allocation (AC-4, AC-7)", async () => {
    const fixture = await seed();
    await tokenEvents(fixture, [
      { id: "e1", atMs: DAY_ONE, input: 100n, cost: "0.000300" },
      { id: "e2", atMs: DAY_TWO, input: 300n, cost: "0.000900" },
    ]);

    const expected = await allocateSessionUsage({
      organizationId: fixture.organizationId,
      agentSessionId: fixture.agentSessionId,
    });
    if (!expected.ok) {
      throw new Error(`fixture did not reconcile: ${expected.error.kind}`);
    }
    const outcome = await persistSessionAllocationProjection({
      organizationId: fixture.organizationId,
      agentSessionId: fixture.agentSessionId,
      implementationPending: false,
    });
    expect(outcome.stored).toBe(true);

    const stored = await readShares(fixture);
    expect(stored.length).toBeGreaterThan(0);
    expect(
      new Set(stored.map((row) => row.bucketStart.toISOString())).size
    ).toBe(2);

    for (const recipient of expected.value.allocation.recipients) {
      const rows = stored.filter(
        (row) => row.recipientArtifactId === recipient.recipientKey
      );
      expect(sum(rows.map((row) => row.provenTokens))).toBe(
        BigInt(recipient.provenTokens)
      );
      expect(sum(rows.map((row) => row.estimatedTokens))).toBe(
        BigInt(recipient.estimatedTokens)
      );
    }
    for (const recipient of expected.value.priced?.recipients ?? []) {
      const rows = stored.filter(
        (row) => row.recipientArtifactId === recipient.recipientKey
      );
      expect(sum(rows.map((row) => row.provenCostMicros ?? 0n))).toBe(
        BigInt(recipient.provenMicros)
      );
      expect(sum(rows.map((row) => row.estimatedCostMicros ?? 0n))).toBe(
        BigInt(recipient.estimatedMicros)
      );
    }

    const session = await readAllocation(fixture);
    const storedTokens =
      sum(stored.map((row) => row.provenTokens)) +
      sum(stored.map((row) => row.estimatedTokens));
    expect(storedTokens + (session?.unattributedTokens ?? 0n)).toBe(
      BigInt(expected.value.allocation.totalTokens)
    );
    const expectedMicros = expected.value.coverage.allocatedCostMicros;
    expect(expectedMicros).not.toBeNull();
    expect(session?.allocatedCostMicros).toBe(BigInt(expectedMicros as number));
    expect(session?.contractVersion).toBe(ATTRIBUTION_CONTRACT_VERSION);
    expect(session?.policyVersion).toBe(SESSION_ALLOCATION_POLICY_VERSION);
  });

  it("stores null, not zero, for a session whose events carry no cost", async () => {
    const fixture = await seed();
    await tokenEvents(fixture, [
      { id: "u1", atMs: DAY_ONE, input: 100n, cost: null },
      { id: "u2", atMs: DAY_TWO, input: 300n, cost: null },
    ]);

    const outcome = await persistSessionAllocationProjection({
      organizationId: fixture.organizationId,
      agentSessionId: fixture.agentSessionId,
      implementationPending: false,
    });
    expect(outcome.stored).toBe(true);

    const stored = await readShares(fixture);
    expect(stored).not.toHaveLength(0);
    for (const row of stored) {
      expect(row.provenCostMicros).toBeNull();
      expect(row.estimatedCostMicros).toBeNull();
    }
    expect(
      sum(stored.map((row) => row.provenTokens + row.estimatedTokens))
    ).toBe(400n);
    const session = await readAllocation(fixture);
    expect(session?.allocatedCostMicros).toBeNull();
    expect(session?.unattributedCostMicros).toBeNull();
    expect(session?.unpricedTokens).toBe(400n);
  });

  it("reads stale when a late event lands between the kernel's read and the write", async () => {
    const fixture = await seed();
    await tokenEvents(fixture, [
      { id: "e1", atMs: DAY_ONE, input: 100n, cost: "0.000300" },
    ]);
    afterKernelRead.hook = async () => {
      await withDb((db) =>
        db.$executeRaw(Prisma.sql`
          UPDATE session_detail
          SET updated_at = clock_timestamp() AT TIME ZONE 'UTC'
          WHERE artifact_id = ${fixture.agentSessionId}::uuid
        `)
      );
    };

    try {
      await persistSessionAllocationProjection({
        organizationId: fixture.organizationId,
        agentSessionId: fixture.agentSessionId,
        implementationPending: false,
      });
    } finally {
      afterKernelRead.hook = null;
    }

    const rows = await withDb((db) =>
      db.$queryRaw<{ stale: boolean }[]>(Prisma.sql`
        SELECT detail.updated_at > allocation.as_of AS stale
        FROM agent_session_allocations AS allocation
        JOIN session_detail AS detail
          ON detail.artifact_id = allocation.session_artifact_id
        WHERE allocation.session_artifact_id = ${fixture.agentSessionId}::uuid
      `)
    );
    expect(rows).toEqual([{ stale: true }]);
  });

  it("refuses an older pass that lands after a newer one (AC-2)", async () => {
    const fixture = await seed();
    await tokenEvents(fixture, [
      { id: "e1", atMs: DAY_ONE, input: 100n, cost: "0.000300" },
    ]);

    await persistSessionAllocationProjection({
      organizationId: fixture.organizationId,
      agentSessionId: fixture.agentSessionId,
      implementationPending: false,
    });
    const afterNewer = await readShares(fixture);

    const future = new Date(Date.now() + 60_000);
    await withDb((db) =>
      db.agentSessionAllocation.updateMany({
        where: {
          organizationId: fixture.organizationId,
          sessionArtifactId: fixture.agentSessionId,
        },
        data: { asOf: future },
      })
    );
    const newerRow = await readAllocation(fixture);
    const older = await persistSessionAllocationProjection({
      organizationId: fixture.organizationId,
      agentSessionId: fixture.agentSessionId,
      implementationPending: false,
    });

    expect(older).toEqual({
      stored: false,
      skip: AllocationProjectionSkip.Superseded,
    });
    const afterOlder = await readAllocation(fixture);
    expect(afterOlder?.asOf).toEqual(future);
    expect(newerRow?.asOf).toEqual(future);
    expect(await readShares(fixture)).toEqual(afterNewer);
  });

  it("reports the first store as a first allocation and the next as a refresh", async () => {
    const fixture = await seed();
    await tokenEvents(fixture, [
      { id: "e1", atMs: DAY_ONE, input: 100n, cost: "0.000300" },
    ]);

    const first = await persistSessionAllocationProjection({
      organizationId: fixture.organizationId,
      agentSessionId: fixture.agentSessionId,
      implementationPending: false,
    });
    const second = await persistSessionAllocationProjection({
      organizationId: fixture.organizationId,
      agentSessionId: fixture.agentSessionId,
      implementationPending: false,
    });

    expect(first).toMatchObject({ stored: true, firstAllocation: true });
    expect(second).toMatchObject({ stored: true, firstAllocation: false });
  });

  it("does not discard a row a newer pass wrote (ISS-13561)", async () => {
    const fixture = await seed();
    await tokenEvents(fixture, [
      { id: "e1", atMs: DAY_ONE, input: 100n, cost: "0.000300" },
    ]);
    await persistSessionAllocationProjection({
      organizationId: fixture.organizationId,
      agentSessionId: fixture.agentSessionId,
      implementationPending: false,
    });
    const future = new Date(Date.now() + 60_000);
    await withDb((db) =>
      db.agentSessionAllocation.updateMany({
        where: {
          organizationId: fixture.organizationId,
          sessionArtifactId: fixture.agentSessionId,
        },
        data: { asOf: future },
      })
    );
    const sharesBefore = await readShares(fixture);

    const outcome = await persistSessionAllocationProjection({
      organizationId: fixture.organizationId,
      agentSessionId: fixture.agentSessionId,
      implementationPending: true,
    });

    expect(outcome).toEqual({
      stored: false,
      skip: AllocationProjectionSkip.ImplementationPending,
    });
    expect((await readAllocation(fixture))?.asOf).toEqual(future);
    expect(await readShares(fixture)).toEqual(sharesBefore);
  });

  it("still discards a row an older pass wrote (ISS-13561)", async () => {
    const fixture = await seed();
    await tokenEvents(fixture, [
      { id: "e1", atMs: DAY_ONE, input: 100n, cost: "0.000300" },
    ]);
    await persistSessionAllocationProjection({
      organizationId: fixture.organizationId,
      agentSessionId: fixture.agentSessionId,
      implementationPending: false,
    });
    expect(await readAllocation(fixture)).not.toBeNull();

    await persistSessionAllocationProjection({
      organizationId: fixture.organizationId,
      agentSessionId: fixture.agentSessionId,
      implementationPending: true,
    });

    expect(await readAllocation(fixture)).toBeNull();
    expect(await readShares(fixture)).toEqual([]);
  });

  it("keeps one organization's shares invisible to another (AC-6)", async () => {
    const mine = await seed();
    const theirs = await seed();
    await tokenEvents(mine, [
      { id: "m1", atMs: DAY_ONE, input: 100n, cost: "0.000300" },
    ]);
    await tokenEvents(theirs, [
      { id: "t1", atMs: DAY_ONE, input: 500n, cost: "0.001500" },
    ]);

    for (const fixture of [mine, theirs]) {
      const outcome = await persistSessionAllocationProjection({
        organizationId: fixture.organizationId,
        agentSessionId: fixture.agentSessionId,
        implementationPending: false,
      });
      expect(outcome.stored).toBe(true);
    }

    const ours = await readShares(mine);
    expect(ours.length).toBeGreaterThan(0);
    expect(
      ours.every((row) => row.recipientArtifactId === mine.documentId)
    ).toBe(true);
    const crossOrg = await withDb((db) =>
      db.agentSessionAllocationShare.findMany({
        where: {
          organizationId: mine.organizationId,
          sessionArtifactId: theirs.agentSessionId,
        },
      })
    );
    expect(crossOrg).toHaveLength(0);
    expect(
      ours.every((row) => row.organizationId === mine.organizationId)
    ).toBe(true);
    expect(
      ours.some((row) => row.organizationId === theirs.organizationId)
    ).toBe(false);
    const theirRows = await readShares(theirs);
    expect(
      theirRows.every((row) => row.organizationId === theirs.organizationId)
    ).toBe(true);
    expect(await readShares(theirs)).not.toHaveLength(0);
  });

  it("reports a JS fault in the projection and stores nothing for the session", async () => {
    const fixture = await seed();
    await tokenEvents(fixture, [
      { id: "ok1", atMs: DAY_ONE, input: 100n, cost: "0.000300" },
    ]);
    await withDb((db) =>
      db.$executeRaw(Prisma.sql`
        INSERT INTO agent_session_token_events (
          id, agent_session_id, external_event_id, model,
          input_tokens, estimated_cost, source_identity,
          event_created_at, created_at
        )
        VALUES (
          ${UNFORMATTABLE_EVENT_ID}::uuid,
          ${fixture.agentSessionId}::uuid,
          'unformattable',
          ${MODEL},
          100,
          0.000300,
          ${UNFORMATTABLE_SOURCE_IDENTITY}::jsonb,
          '280000-01-01 00:00:00'::timestamp(3),
          now()
        )
      `)
    );

    const marker = "committed-beside-a-failing-projection";
    await withDb((db) =>
      db.agentSessionTokenEvent.create({
        data: {
          agentSessionId: fixture.agentSessionId,
          externalEventId: marker,
          model: MODEL,
          inputTokens: 1n,
          sourceIdentity: {
            availability: TokenSourceIdentityAvailability.Available,
            scheme: "test",
            sourceRecordIds: [marker],
          },
          eventCreatedAt: new Date(DAY_ONE),
        },
        select: { id: true },
      })
    );
    const outcome = await persistSessionAllocationProjection({
      organizationId: fixture.organizationId,
      agentSessionId: fixture.agentSessionId,
      implementationPending: false,
    });

    expect(outcome.stored).toBe(false);
    const committed = await withDb((db) =>
      db.agentSessionTokenEvent.findFirst({
        where: {
          agentSessionId: fixture.agentSessionId,
          externalEventId: marker,
        },
        select: { id: true },
      })
    );
    expect(committed).not.toBeNull();
    expect(await readShares(fixture)).toHaveLength(0);
    expect(await readAllocation(fixture)).toBeNull();
  });

  it("drops a recipient's rows when a recomputation no longer allocates to it", async () => {
    const fixture = await seed();
    await tokenEvents(fixture, [
      { id: "e1", atMs: DAY_ONE, input: 100n, cost: "0.000300" },
    ]);

    await persistSessionAllocationProjection({
      organizationId: fixture.organizationId,
      agentSessionId: fixture.agentSessionId,
      implementationPending: false,
    });
    const first = await readShares(fixture);
    expect(first.map((row) => row.recipientArtifactId)).toContain(
      fixture.documentId
    );

    await withDb((db) =>
      db.agentSessionOperationEvidence.deleteMany({
        where: {
          organizationId: fixture.organizationId,
          agentSessionId: fixture.agentSessionId,
        },
      })
    );
    const outcome = await persistSessionAllocationProjection({
      organizationId: fixture.organizationId,
      agentSessionId: fixture.agentSessionId,
      implementationPending: false,
    });
    expect(outcome.stored).toBe(true);

    const second = await readShares(fixture);
    expect(second).toHaveLength(0);
    expect(second.length).toBeLessThan(first.length);
    const session = await readAllocation(fixture);
    expect(session?.recipientCount).toBe(0);
    expect(session?.unattributedTokens).toBe(session?.measuredTokens);
  });
});

async function seed(): Promise<Fixture> {
  const organizationId = await tracker.create();
  const user = await createTestUser(organizationId);
  const projectId = await createTestProject(organizationId, user.id);
  const agentSessionId = await createTestSessionDetail({
    organizationId,
    userId: user.id,
    label: "allocation-projection",
  });
  const documentId = await withDb(async (db) => {
    const document = await db.artifact.create({
      data: {
        name: "Plan",
        slug: generateSlug(),
        type: ArtifactType.DOCUMENT,
        subtype: ArtifactSubtype.PRD,
        status: DocumentStatus.Draft,
        organizationId,
        createdById: user.id,
        projectId,
      },
      select: { id: true },
    });
    const receiptId = await seedCommittedCreateReceipt(db, {
      organizationId,
      principalUserId: user.id,
      createdArtifactId: document.id,
      at: new Date(DAY_ONE),
    });
    await db.agentSessionOperationEvidence.create({
      data: {
        organizationId,
        agentSessionId,
        receiptId,
        claimKey: `claude:${document.id}`,
        targetArtifactId: document.id,
        relationshipKind: AttributionRelationshipKind.Creation,
        outcome: OperationEvidenceOutcome.Committed,
        operationKind: OperationKind.Create,
        source: OperationSource.Mcp,
        invokedAt: new Date(DAY_ONE),
        extractorVersion: 1,
        policyVersion: 1,
      },
      select: { id: true },
    });
    return document.id;
  });
  return { organizationId, agentSessionId, documentId };
}

function tokenEvents(
  fixture: Fixture,
  events: { id: string; atMs: number; input: bigint; cost: string | null }[]
): Promise<unknown> {
  return withDb((db) =>
    db.agentSessionTokenEvent.createMany({
      data: events.map((event) => ({
        agentSessionId: fixture.agentSessionId,
        externalEventId: event.id,
        model: MODEL,
        inputTokens: event.input,
        estimatedCost:
          event.cost === null ? null : new Prisma.Decimal(event.cost),
        sourceIdentity: {
          availability: TokenSourceIdentityAvailability.Available,
          scheme: "test",
          sourceRecordIds: [event.id],
        },
        eventCreatedAt: new Date(event.atMs),
      })),
    })
  );
}

function readShares(fixture: Fixture) {
  return withDb((db) =>
    db.agentSessionAllocationShare.findMany({
      where: {
        organizationId: fixture.organizationId,
        sessionArtifactId: fixture.agentSessionId,
      },
      orderBy: [{ recipientArtifactId: "asc" }, { bucketStart: "asc" }],
    })
  );
}

function readAllocation(fixture: Fixture) {
  return withDb((db) =>
    db.agentSessionAllocation.findFirst({
      where: {
        organizationId: fixture.organizationId,
        sessionArtifactId: fixture.agentSessionId,
      },
    })
  );
}

function sum(values: readonly bigint[]): bigint {
  return values.reduce((total, value) => total + value, 0n);
}
