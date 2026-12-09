import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { AgentComponentInvocationSyncRejectReason } from "@repo/api/src/types/agent-component-invocation";
import { describe, test } from "vitest";
import {
  AGENT_COMPONENT_INVOCATION_SYNC_OUTBOX_TABLE,
  AgentComponentInvocationSyncLocalError,
  buildAgentComponentInvocationSyncSourceKey,
} from "../src/main/agent-sync/agent-component-invocation-sync-constants.js";
import { runInvocationSyncOutboxIntegrityCheck } from "../src/main/database/invocation-sync-outbox-integrity.js";
import { OutboxStatus } from "../src/shared/sync-lane-contract.js";
import {
  collectInvocationSyncOutboxIssues as collectIssues,
  type Db,
  makeInvocationSyncDir,
  NOW,
  openDb,
} from "./helpers/invocation-sync-fixtures.js";

const ABANDONED_CATEGORY = "abandoned_invocation_sync_outbox_part";

describe("ISS-5855 a legacy abandonment marker is still reported", () => {
  test("a part parked by an earlier build raises the abandoned-part issue", async () => {
    const dir = await makeInvocationSyncDir("aci-legacy-marker-");
    const db = await openDb(dir);
    const target = buildAgentComponentInvocationSyncSourceKey("target-legacy");
    try {
      await seedParkedRow(db, {
        target,
        sessionId: "session-legacy-abandoned",
        status: OutboxStatus.DeadLettered,
        lastError: AgentComponentInvocationSyncRejectReason.SessionMissing,
      });

      const probe = await runInvocationSyncOutboxIntegrityCheck(
        db.prisma,
        Date.parse(NOW)
      );

      assert.equal(
        probe.recentlyAbandonedPartRows,
        1,
        "a dead letter written under the previous marker is the same loss"
      );
      assert.equal(
        probe.recentlyQuarantinedCorruptRows,
        0,
        "nothing about this row says the local store is corrupt"
      );
      assert.deepEqual(
        collectIssues(probe).map((issue) => issue.category),
        [ABANDONED_CATEGORY]
      );
      assert.equal(
        collectIssues(probe)[0]?.object,
        AGENT_COMPONENT_INVOCATION_SYNC_OUTBOX_TABLE
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a part still deferring under the same ack reason raises nothing", async () => {
    const dir = await makeInvocationSyncDir("aci-legacy-deferring-");
    const db = await openDb(dir);
    const target =
      buildAgentComponentInvocationSyncSourceKey("target-deferring");
    try {
      await seedParkedRow(db, {
        target,
        sessionId: "session-legacy-deferring",
        status: OutboxStatus.Pending,
        lastError: AgentComponentInvocationSyncRejectReason.SessionMissing,
      });

      const probe = await runInvocationSyncOutboxIntegrityCheck(
        db.prisma,
        Date.parse(NOW)
      );

      assert.equal(
        probe.recentlyAbandonedPartRows,
        0,
        "a queued row is still being retried — it is not a loss"
      );
      assert.equal(
        probe.unreadableCreatedAtRows,
        0,
        "its created_at is readable, so it is not ISS-6209's population either"
      );
      assert.deepEqual(collectIssues(probe), []);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a content-rejected dead letter is still outside the reported set", async () => {
    const dir = await makeInvocationSyncDir("aci-legacy-content-");
    const db = await openDb(dir);
    const target = buildAgentComponentInvocationSyncSourceKey("target-content");
    try {
      await seedParkedRow(db, {
        target,
        sessionId: "session-content-rejected",
        status: OutboxStatus.DeadLettered,
        lastError: AgentComponentInvocationSyncRejectReason.ValidationFailed,
      });

      const probe = await runInvocationSyncOutboxIntegrityCheck(
        db.prisma,
        Date.parse(NOW)
      );

      assert.equal(probe.recentlyAbandonedPartRows, 0);
      assert.equal(probe.recentlyQuarantinedCorruptRows, 0);
      assert.deepEqual(collectIssues(probe), []);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("legacy and current markers are counted as one population", async () => {
    const dir = await makeInvocationSyncDir("aci-legacy-mixed-");
    const db = await openDb(dir);
    const target = buildAgentComponentInvocationSyncSourceKey("target-mixed");
    try {
      await seedParkedRow(db, {
        target,
        sessionId: "session-mixed-legacy",
        status: OutboxStatus.DeadLettered,
        lastError: AgentComponentInvocationSyncRejectReason.SessionMissing,
      });
      await seedParkedRow(db, {
        target,
        sessionId: "session-mixed-current",
        status: OutboxStatus.DeadLettered,
        lastError:
          AgentComponentInvocationSyncLocalError.SessionMissingHorizonExhausted,
      });

      const probe = await runInvocationSyncOutboxIntegrityCheck(
        db.prisma,
        Date.parse(NOW)
      );

      assert.equal(
        probe.recentlyAbandonedPartRows,
        2,
        "a rename does not make two findings out of one"
      );
      assert.deepEqual(
        collectIssues(probe).map((issue) => issue.category),
        [ABANDONED_CATEGORY],
        "one category, however the rows are marked"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

function seedParkedRow(
  db: Db,
  row: {
    target: string;
    sessionId: string;
    status: string;
    lastError: string;
  }
): Promise<unknown> {
  return db.prisma.write((client) =>
    client.agentComponentInvocationSyncOutbox.create({
      data: {
        sourceKey: row.target,
        externalSessionId: row.sessionId,
        externalGenerationId: "g".repeat(64),
        partIndex: 0,
        partCount: 1,
        partHash: "h".repeat(64),
        sourceUpdatedAt: NOW,
        dataRevision: 1,
        sourceSequence: 0,
        payload: "{}",
        status: row.status,
        lastError: row.lastError,
        createdAt: NOW,
        updatedAt: NOW,
      },
    })
  );
}
