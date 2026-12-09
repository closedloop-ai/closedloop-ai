import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { AgentComponentInvocationSyncLocalError } from "../src/main/agent-sync/agent-component-invocation-sync-constants.js";
import { InvocationRowRetryDeadLetterCause } from "../src/main/agent-sync/invocation-sync-rejection-policy.js";
import {
  deadLetteredOutboxWriteWhere,
  decideOutboxFailure,
  invocationOutboxDeadLetterFields,
  invocationOutboxRetryFields,
  OutboxFailureOutcome,
  outboxDeadLetterFields,
  outboxPreserveCountersRePendFields,
  outboxRePendFields,
  outboxRetryFields,
  pendingOutboxWriteWhere,
  readyOutboxWhere,
} from "../src/main/sync/durable-outbox.js";
import {
  asOutboxStatus,
  OutboxStatus,
} from "../src/shared/sync-lane-contract.js";

const NOW_ISO = "2026-08-03T12:00:00.000Z";
const NOW_MS = Date.parse(NOW_ISO);
const BASE_MS = 30_000;
const MAX_MS = 15 * 60_000;

describe("sync-lane contract: OutboxStatus", () => {
  test("narrows every member and rejects anything else", () => {
    assert.equal(asOutboxStatus("pending"), OutboxStatus.Pending);
    assert.equal(asOutboxStatus("dead_lettered"), OutboxStatus.DeadLettered);
    assert.equal(asOutboxStatus("withheld"), OutboxStatus.Withheld);
    assert.equal(asOutboxStatus("uploading"), null);
    assert.equal(asOutboxStatus(""), null);
  });
});

describe("readyOutboxWhere", () => {
  test("scopes to the sourceKey, pending only, and past-due backoff", () => {
    const where = readyOutboxWhere("agent_sessions:target-1", NOW_ISO);
    assert.equal(where.sourceKey, "agent_sessions:target-1");
    assert.equal(where.status, OutboxStatus.Pending);
    assert.deepEqual(where.OR, [
      { nextAttemptAt: null },
      { nextAttemptAt: { lte: NOW_ISO } },
    ]);
  });
});

describe("outboxDeadLetterFields", () => {
  test("records the reason, clears the scheduled retry, keeps the burned count", () => {
    const fields = outboxDeadLetterFields({
      reason: "validation_failed",
      nowIso: NOW_ISO,
      attemptCount: 4,
    });
    assert.equal(fields.status, OutboxStatus.DeadLettered);
    assert.equal(fields.lastError, "validation_failed");
    assert.equal(fields.nextAttemptAt, null);
    assert.equal(fields.attemptCount, 4);
    assert.equal(fields.updatedAt, NOW_ISO);
  });

  test("omits attemptCount entirely when the caller has none to report", () => {
    const fields = outboxDeadLetterFields({
      reason: "invalid_persisted_payload",
      nowIso: NOW_ISO,
    });
    assert.equal("attemptCount" in fields, false);
  });
});

describe("outboxRetryFields", () => {
  test("never writes status, so a retry cannot resurrect a dead-lettered row", () => {
    const fields = outboxRetryFields({
      attemptCount: 2,
      nextAttemptAt: "2026-08-03T12:01:00.000Z",
      reason: "ingestion_failed",
      nowIso: NOW_ISO,
    });
    assert.equal("status" in fields, false);
    assert.deepEqual(fields, {
      attemptCount: 2,
      nextAttemptAt: "2026-08-03T12:01:00.000Z",
      lastError: "ingestion_failed",
      updatedAt: NOW_ISO,
    });
  });
});

describe("invocation durable outbox fields", () => {
  test("scopes pending and dead-lettered writes by status", () => {
    assert.deepEqual(
      pendingOutboxWriteWhere({ sourceKey: "invocations:target-1" }),
      {
        sourceKey: "invocations:target-1",
        status: OutboxStatus.Pending,
      }
    );
    assert.deepEqual(
      deadLetteredOutboxWriteWhere({ sourceKey: "invocations:target-1" }),
      {
        sourceKey: "invocations:target-1",
        status: OutboxStatus.DeadLettered,
      }
    );
  });

  test("composes shared retry fields with invocation-only durability columns", () => {
    assert.deepEqual(
      invocationOutboxRetryFields({
        attemptCount: 7,
        permanentAttemptCount: 2,
        nextAttemptAt: "2026-08-03T12:01:00.000Z",
        reason: InvocationRowRetryDeadLetterCause.AckMismatch,
        nowIso: NOW_ISO,
        laneStalledSince: null,
      }),
      {
        attemptCount: 7,
        permanentAttemptCount: 2,
        nextAttemptAt: "2026-08-03T12:01:00.000Z",
        lastError: InvocationRowRetryDeadLetterCause.AckMismatch,
        laneStalledSince: null,
        updatedAt: NOW_ISO,
      }
    );
  });

  test("dead-letters invocation rows without preserving a lane stall", () => {
    assert.deepEqual(
      invocationOutboxDeadLetterFields({
        attemptCount: 5,
        permanentAttemptCount: 3,
        reason:
          AgentComponentInvocationSyncLocalError.EnvironmentalStallExhausted,
        nowIso: NOW_ISO,
      }),
      {
        status: OutboxStatus.DeadLettered,
        attemptCount: 5,
        permanentAttemptCount: 3,
        nextAttemptAt: null,
        lastError:
          AgentComponentInvocationSyncLocalError.EnvironmentalStallExhausted,
        laneStalledSince: null,
        updatedAt: NOW_ISO,
      }
    );
  });
});

describe("outboxRePendFields", () => {
  test("restores pending and restarts the bounded budget from scratch", () => {
    assert.deepEqual(outboxRePendFields(NOW_ISO), {
      status: OutboxStatus.Pending,
      attemptCount: 0,
      nextAttemptAt: null,
      lastError: null,
      updatedAt: NOW_ISO,
    });
  });

  test("can re-pend while preserving lane-owned retry counters", () => {
    assert.deepEqual(outboxPreserveCountersRePendFields(NOW_ISO), {
      status: OutboxStatus.Pending,
      nextAttemptAt: null,
      lastError: null,
      updatedAt: NOW_ISO,
    });
  });
});

describe("decideOutboxFailure", () => {
  test("retries a transient failure on the shared exponential ladder", () => {
    const decision = decideOutboxFailure({
      attemptCount: 0,
      maxAttempts: 5,
      permanent: false,
      nowMs: NOW_MS,
      baseMs: BASE_MS,
      maxMs: MAX_MS,
    });
    assert.equal(decision.outcome, OutboxFailureOutcome.Retry);
    assert.equal(decision.attemptCount, 1);
    assert.equal(
      decision.outcome === OutboxFailureOutcome.Retry
        ? decision.nextAttemptAtMs
        : null,
      NOW_MS + BASE_MS
    );
  });

  test("doubles the backoff per attempt and pins at the cap", () => {
    const delayAt = (attemptCount: number): number => {
      const decision = decideOutboxFailure({
        attemptCount,
        maxAttempts: 999,
        permanent: false,
        nowMs: NOW_MS,
        baseMs: BASE_MS,
        maxMs: MAX_MS,
      });
      assert.equal(decision.outcome, OutboxFailureOutcome.Retry);
      return decision.outcome === OutboxFailureOutcome.Retry
        ? decision.nextAttemptAtMs - NOW_MS
        : Number.NaN;
    };
    assert.equal(delayAt(0), BASE_MS);
    assert.equal(delayAt(1), BASE_MS * 2);
    assert.equal(delayAt(2), BASE_MS * 4);
    assert.equal(delayAt(40), MAX_MS);
  });

  test("dead-letters a permanent failure once the budget is exhausted", () => {
    const decision = decideOutboxFailure({
      attemptCount: 4,
      maxAttempts: 5,
      permanent: true,
      nowMs: NOW_MS,
      baseMs: BASE_MS,
      maxMs: MAX_MS,
    });
    assert.equal(decision.outcome, OutboxFailureOutcome.DeadLetter);
    assert.equal(decision.attemptCount, 5);
  });

  test("a permanent failure still retries while budget remains", () => {
    const decision = decideOutboxFailure({
      attemptCount: 3,
      maxAttempts: 5,
      permanent: true,
      nowMs: NOW_MS,
      baseMs: BASE_MS,
      maxMs: MAX_MS,
    });
    assert.equal(decision.outcome, OutboxFailureOutcome.Retry);
    assert.equal(decision.attemptCount, 4);
  });

  test("a TRANSIENT failure never dead-letters, however many attempts it burned", () => {
    const decision = decideOutboxFailure({
      attemptCount: 99,
      maxAttempts: 5,
      permanent: false,
      nowMs: NOW_MS,
      baseMs: BASE_MS,
      maxMs: MAX_MS,
    });
    assert.equal(decision.outcome, OutboxFailureOutcome.Retry);
    assert.equal(decision.attemptCount, 100);
  });
});
