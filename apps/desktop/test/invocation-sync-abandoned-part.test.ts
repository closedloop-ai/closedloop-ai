import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import {
  AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION,
  AgentComponentInvocationSyncRejectReason,
} from "@repo/api/src/types/agent-component-invocation";
import { describe, test } from "vitest";
import {
  AGENT_COMPONENT_INVOCATION_SYNC_OUTBOX_TABLE,
  AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
  AgentComponentInvocationSyncLocalError,
  buildAgentComponentInvocationSyncSourceKey,
} from "../src/main/agent-sync/agent-component-invocation-sync-constants.js";
import { AgentComponentInvocationSyncService } from "../src/main/agent-sync/agent-component-invocation-sync-service.js";
import { SESSION_MISSING_MAX_RETRY_AGE_MS } from "../src/main/agent-sync/invocation-sync-rejection-policy.js";
import { readInvocationSyncOutboxObservedThroughMs } from "../src/main/database/invocation-sync-integrity-observation.js";
import {
  INVOCATION_SYNC_OUTBOX_INTEGRITY_PAGE_SIZE,
  INVOCATION_SYNC_OUTBOX_INTEGRITY_SCHEMA,
  INVOCATION_SYNC_OUTBOX_QUARANTINE_REPORT_WINDOW_MS,
  runInvocationSyncOutboxIntegrityCheck,
} from "../src/main/database/invocation-sync-outbox-integrity.js";
import type {
  DesktopPrisma,
  DesktopPrismaReadClient,
} from "../src/main/database/prisma-client.js";
import { OutboxStatus } from "../src/shared/sync-lane-contract.js";
import {
  collectInvocationSyncOutboxIssues as collectIssues,
  type Db,
  deliveryRows,
  makeInvocationSyncDir,
  NOW,
  openDb,
  SKILL_CONTENT_V1,
  sessionMissingService,
  skillSession,
} from "./helpers/invocation-sync-fixtures.js";
import {
  FakeSource,
  part,
  SESSION_MISSING_HORIZON_INTACT_AT,
  SESSION_MISSING_HORIZON_SPENT_AT,
} from "./helpers/invocation-sync-service-fixtures.js";

const ABANDONED_CATEGORY = "abandoned_invocation_sync_outbox_part";

const CORRUPT_CATEGORY = "unreadable_invocation_sync_outbox_timestamp";

describe("ISS-5855 the lane names its own terminal cause when it abandons a part", () => {
  test("an outlived part is dead-lettered with the abandonment cause, not the ack reason", async () => {
    const source = new FakeSource(part());
    await abandoningService(
      source,
      SESSION_MISSING_HORIZON_SPENT_AT
    ).syncOnce();

    assert.equal(
      source.deadLetterCalls,
      1,
      "a part that has outlived its horizon must be abandoned"
    );
    assert.equal(
      source.deadLetteredError,
      AgentComponentInvocationSyncLocalError.SessionMissingHorizonExhausted,
      "the row must record why THIS LANE gave up, not what the cloud said on one attempt"
    );
    assert.notEqual(
      source.deadLetteredError,
      AgentComponentInvocationSyncRejectReason.SessionMissing,
      "the ack reason cannot distinguish an abandoned row from a deferring one"
    );
  });

  test("a part still inside its horizon is not abandoned and records no cause", async () => {
    const source = new FakeSource(part());
    await abandoningService(
      source,
      SESSION_MISSING_HORIZON_INTACT_AT
    ).syncOnce();

    assert.equal(
      source.deadLetterCalls,
      0,
      "a part inside its horizon is still deferring — the parent may yet arrive"
    );
    assert.equal(
      source.deadLetteredError,
      null,
      "nothing may be recorded as abandoned while the row is still retrying"
    );
    assert.equal(
      source.entries.length,
      1,
      "the part must remain queued for its next attempt"
    );
  });

  test("a content-rejected part still records the cloud's ack reason", async () => {
    const source = new FakeSource(part(), 4).withPermanentAttemptCount(4);
    const service = new AgentComponentInvocationSyncService({
      isReady: () => true,
      getSource: () => source,
      getComputeTargetId: () => "target-1",
      sendPart: (pending) =>
        Promise.resolve(
          rejectionAck(
            pending,
            AgentComponentInvocationSyncRejectReason.ValidationFailed
          )
        ),
      now: () => new Date(SESSION_MISSING_HORIZON_SPENT_AT),
    });

    await service.syncOnce();

    assert.equal(source.deadLetterCalls, 1);
    assert.equal(
      source.deadLetteredError,
      AgentComponentInvocationSyncRejectReason.ValidationFailed,
      "a row the cloud refused on its own content is not an ISS-5855 abandonment"
    );
  });
});

describe("ISS-5855 the abandonment reaches the monitored store-integrity event", () => {
  test("a part abandoned by the lane raises the abandoned-part issue", async () => {
    const dir = await makeInvocationSyncDir("aci-abandoned-");
    const db = await openDb(dir);
    const sessionId = "session-abandoned-parent";
    const computeTargetId = "target-abandoned";
    const target = buildAgentComponentInvocationSyncSourceKey(computeTargetId);
    try {
      await seedDeliveryRow(db, sessionId, target);
      await ageDeliveryRow(db, target, sessionId, horizonSpentCreatedAt());

      await sessionMissingService(db, computeTargetId).syncOnce();

      const parked = await deliveryRows(db, target, sessionId);
      assert.equal(
        parked[0]?.status,
        OutboxStatus.DeadLettered,
        "the lane must abandon a part whose parent never arrived in time"
      );
      assert.equal(
        parked[0]?.last_error,
        AgentComponentInvocationSyncLocalError.SessionMissingHorizonExhausted,
        "the abandonment must be selectable by the probe that reports it"
      );

      const parkedAtMs = Date.parse(parked[0]?.updated_at ?? "");
      assert.ok(
        Number.isFinite(parkedAtMs),
        "the dead-letter write must stamp a readable updated_at"
      );
      const probe = await runInvocationSyncOutboxIntegrityCheck(
        db.prisma,
        parkedAtMs + INVOCATION_SYNC_OUTBOX_QUARANTINE_REPORT_WINDOW_MS - 1
      );
      assert.equal(
        probe.recentlyAbandonedPartRows,
        1,
        "the permanently-lost part must be counted for the whole report window"
      );
      assert.equal(
        probe.unreadableCreatedAtRows,
        0,
        "nothing is wrong with this store — the parent is what is missing"
      );
      assert.deepEqual(
        collectIssues(probe).map((issue) => issue.category),
        [ABANDONED_CATEGORY],
        "the loss must reach the already-monitored store-integrity event"
      );
      assert.equal(
        collectIssues(probe)[0]?.object,
        AGENT_COMPONENT_INVOCATION_SYNC_OUTBOX_TABLE,
        "the issue names the table only — the row stays in the main-process log"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a part whose parent is merely late raises nothing", async () => {
    const dir = await makeInvocationSyncDir("aci-abandoned-within-");
    const db = await openDb(dir);
    const sessionId = "session-late-parent";
    const computeTargetId = "target-late";
    const target = buildAgentComponentInvocationSyncSourceKey(computeTargetId);
    try {
      await seedDeliveryRow(db, sessionId, target);
      await ageDeliveryRow(db, target, sessionId, horizonIntactCreatedAt());

      await sessionMissingService(db, computeTargetId).syncOnce();

      const deferred = await deliveryRows(db, target, sessionId);
      assert.equal(
        deferred[0]?.status,
        OutboxStatus.Pending,
        "a part inside its horizon must still be queued, not abandoned"
      );

      const probe = await runInvocationSyncOutboxIntegrityCheck(
        db.prisma,
        Date.parse(NOW)
      );
      assert.equal(
        probe.recentlyAbandonedPartRows,
        0,
        "a retrying part is not a loss and must not be reported as one"
      );
      assert.deepEqual(
        collectIssues(probe),
        [],
        "the monitored event must stay silent while the lane is still trying"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("past its report window a reported abandoned part stops raising the issue", async () => {
    const dir = await makeInvocationSyncDir("aci-abandoned-window-");
    const db = await openDb(dir);
    const sessionId = "session-abandoned-window";
    const computeTargetId = "target-window";
    const target = buildAgentComponentInvocationSyncSourceKey(computeTargetId);
    try {
      await seedDeliveryRow(db, sessionId, target);
      await ageDeliveryRow(db, target, sessionId, horizonSpentCreatedAt());
      await sessionMissingService(db, computeTargetId).syncOnce();

      const parked = await deliveryRows(db, target, sessionId);
      const parkedAtMs = Date.parse(parked[0]?.updated_at ?? "");
      assert.ok(
        Number.isFinite(parkedAtMs),
        "the dead-letter write must stamp a readable updated_at"
      );

      const reported = await runInvocationSyncOutboxIntegrityCheck(
        db.prisma,
        parkedAtMs + 1
      );
      assert.equal(
        reported.recentlyAbandonedPartRows,
        1,
        "the loss must reach the monitor before the window may retire it"
      );

      const afterWindow = await runInvocationSyncOutboxIntegrityCheck(
        db.prisma,
        parkedAtMs + INVOCATION_SYNC_OUTBOX_QUARANTINE_REPORT_WINDOW_MS
      );
      assert.equal(afterWindow.recentlyAbandonedPartRows, 0);
      assert.deepEqual(collectIssues(afterWindow), []);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the widened scan pages over parked rows without losing or double-counting", async () => {
    const dir = await makeInvocationSyncDir("aci-abandoned-page-");
    const db = await openDb(dir);
    const target = buildAgentComponentInvocationSyncSourceKey("target-page");
    const totalRows = INVOCATION_SYNC_OUTBOX_INTEGRITY_PAGE_SIZE + 7;
    const perPopulation = totalRows / 3;
    try {
      await db.prisma.write((client) =>
        client.agentComponentInvocationSyncOutbox.createMany({
          data: Array.from({ length: totalRows }, (_, index) => ({
            sourceKey: target,
            externalSessionId: `session-page-${`${index}`.padStart(4, "0")}`,
            externalGenerationId: "g".repeat(64),
            partIndex: 0,
            partCount: 1,
            partHash: "h".repeat(64),
            sourceUpdatedAt: NOW,
            dataRevision: 1,
            sourceSequence: 0,
            payload: "{}",
            ...pagedRowState(index),
            updatedAt: NOW,
          })),
        })
      );

      const scanned = await runInvocationSyncOutboxIntegrityCheck(
        db.prisma,
        Date.parse(NOW)
      );

      assert.equal(
        scanned.recentlyAbandonedPartRows,
        perPopulation,
        "every abandoned row across every page must be counted exactly once"
      );
      assert.equal(
        scanned.recentlyQuarantinedCorruptRows,
        perPopulation,
        "the ISS-6209 parked population must page correctly alongside it"
      );
      assert.equal(
        scanned.unreadableCreatedAtRows,
        perPopulation,
        "the pending population must not be disturbed by the widened match"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("corruption and abandonment raise distinct categories, not one merged issue", () => {
    const issues = collectIssues({
      unreadableCreatedAtRows: 0,
      recentlyQuarantinedCorruptRows: 2,
      recentlyAbandonedPartRows: 3,
    });

    assert.deepEqual(issues.map((issue) => issue.category).toSorted(), [
      ABANDONED_CATEGORY,
      CORRUPT_CATEGORY,
    ]);
  });

  test("a db-host answering without the new count degrades to no issue", () => {
    const older = INVOCATION_SYNC_OUTBOX_INTEGRITY_SCHEMA.parse({
      unreadableCreatedAtRows: 0,
    });
    assert.equal(older.recentlyAbandonedPartRows, undefined);
    assert.deepEqual(collectIssues(older), []);

    const current = INVOCATION_SYNC_OUTBOX_INTEGRITY_SCHEMA.parse({
      unreadableCreatedAtRows: 0,
      recentlyAbandonedPartRows: 1,
    });
    assert.deepEqual(
      collectIssues(current).map((issue) => issue.category),
      [ABANDONED_CATEGORY],
      "a host that DOES report the count must still raise the issue"
    );
  });

  test("ISS-7980: a rejected observation write rejects the check without advancing its marker", async () => {
    const dir = await makeInvocationSyncDir("aci-observation-reject-");
    const db = await openDb(dir);
    const writeError = new Error("observation write rejected");
    let writeCalls = 0;
    const rejectingObservationPrisma = {
      read: <T>(
        run: (client: DesktopPrismaReadClient) => Promise<T>
      ): Promise<T> => db.prisma.read(run),
      write: (): Promise<never> => {
        writeCalls += 1;
        return Promise.reject(writeError);
      },
    } as unknown as DesktopPrisma;
    try {
      await assert.rejects(
        () =>
          runInvocationSyncOutboxIntegrityCheck(
            rejectingObservationPrisma,
            Date.parse(NOW)
          ),
        (error: unknown) => error === writeError
      );

      assert.equal(
        writeCalls,
        1,
        "the completed scan must attempt its durable observation write"
      );
      assert.equal(
        await db.prisma.read((reader) =>
          readInvocationSyncOutboxObservedThroughMs(reader)
        ),
        undefined,
        "a failed observation write must not fabricate marker advancement"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

function abandoningService(
  source: FakeSource,
  nowIso: string
): AgentComponentInvocationSyncService {
  return new AgentComponentInvocationSyncService({
    isReady: () => true,
    getSource: () => source,
    getComputeTargetId: () => "target-1",
    sendPart: (pending) =>
      Promise.resolve(
        rejectionAck(
          pending,
          AgentComponentInvocationSyncRejectReason.SessionMissing
        )
      ),
    now: () => new Date(nowIso),
  });
}

function rejectionAck(
  pending: {
    externalGenerationId: string;
    partIndex: number;
    partHash: string;
  },
  reason: AgentComponentInvocationSyncRejectReason
) {
  return {
    kind: "ack" as const,
    ack: {
      accepted: false as const,
      protocolVersion: AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION,
      externalGenerationId: pending.externalGenerationId,
      partIndex: pending.partIndex,
      partHash: pending.partHash,
      reason,
    },
  };
}

async function seedDeliveryRow(
  db: Db,
  sessionId: string,
  targetSourceKey: string
): Promise<void> {
  await db.importer.importSession(
    skillSession(sessionId, [SKILL_CONTENT_V1]),
    "claude"
  );
  const prepare = db.syncSource.prepareInvocationSyncTarget;
  if (!prepare) {
    throw new Error("the on-disk sync source cannot promote delivery rows");
  }
  await prepare(
    targetSourceKey,
    AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
    10
  );
  const seeded = await deliveryRows(db, targetSourceKey, sessionId);
  if (seeded.length !== 1 || seeded[0]?.status !== OutboxStatus.Pending) {
    throw new Error("the fixture must promote exactly one pending part");
  }
}

function ageDeliveryRow(
  db: Db,
  targetSourceKey: string,
  sessionId: string,
  createdAt: string
): Promise<number> {
  return db.prisma.write((client) =>
    client.$executeRawUnsafe(
      `UPDATE agent_component_invocation_sync_outbox
          SET created_at = $1
        WHERE source_key = $2 AND external_session_id = $3`,
      createdAt,
      targetSourceKey,
      sessionId
    )
  );
}

function pagedRowState(index: number): {
  status: string;
  lastError: string | null;
  createdAt: string;
} {
  const population = index % 3;
  if (population === 0) {
    return {
      status: OutboxStatus.DeadLettered,
      lastError:
        AgentComponentInvocationSyncLocalError.SessionMissingHorizonExhausted,
      createdAt: horizonSpentCreatedAt(),
    };
  }
  if (population === 1) {
    return {
      status: OutboxStatus.DeadLettered,
      lastError: AgentComponentInvocationSyncLocalError.CorruptCreatedAt,
      createdAt: horizonSpentCreatedAt(),
    };
  }
  return {
    status: OutboxStatus.Pending,
    lastError: null,
    createdAt: "not-a-timestamp",
  };
}

function horizonSpentCreatedAt(): string {
  return new Date(
    Date.parse(NOW) - SESSION_MISSING_MAX_RETRY_AGE_MS
  ).toISOString();
}

function horizonIntactCreatedAt(): string {
  return new Date(
    Date.parse(NOW) - SESSION_MISSING_MAX_RETRY_AGE_MS + 1000
  ).toISOString();
}
