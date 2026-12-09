import assert from "node:assert/strict";
import { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import { test } from "vitest";
import {
  ACK_OMITTED_BACKOFF_MS,
  DEAD_LETTER_RETRY_MAX_MS,
  MAX_ACK_OMITTED_DEAD_LETTERS,
  MAX_CONSECUTIVE_ACK_OMITTED,
} from "../src/main/agent-sync/agent-session-sync-backoff-policy.js";
import type { AgentSessionSyncTransportPayload } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import type { OutboxClearResult } from "../src/main/agent-sync/outbox-clear-result.js";
import type { SessionSyncBatchEvent } from "../src/main/telemetry/app-otel-runtime.js";
import { DesktopSyncBatchOutcome } from "../src/main/telemetry/app-otel-runtime.js";
import {
  flushAgentSessionSync,
  makeOversizedSession,
  makeService,
  makeServiceWithIdentity,
  runWithMockedNow,
} from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

test("FEA-3473 AC-1: a kill mid-batch after PARTIAL acks re-uploads only the un-acked rows on restart", async () => {
  const TARGET = "target-ac1";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const source = new FakeSyncSource([
    makeSyncedSession("s6", "2026-06-08T12:06:00.000Z"),
    makeSyncedSession("s5", "2026-06-08T12:05:00.000Z"),
    makeSyncedSession("s4", "2026-06-08T12:04:00.000Z"),
    makeSyncedSession("s3", "2026-06-08T12:03:00.000Z"),
    makeSyncedSession("s2", "2026-06-08T12:02:00.000Z"),
    makeSyncedSession("s1", "2026-06-08T12:01:00.000Z"),
  ]);

  await runWithMockedNow(async ({ advance }) => {
    const firstRunSent: string[][] = [];
    const first = makeServiceWithIdentity(
      source,
      (batch) => {
        firstRunSent.push(batch.sessions.map((s) => s.externalSessionId));
        if (firstRunSent.length > 1) {
          return Promise.reject(new Error("killed after the partial ack"));
        }
        return Promise.resolve({
          accepted: true as const,
          acceptedSessionIds: ["s6", "s5", "s4"],
        });
      },
      TARGET
    );
    first.start();
    for (let i = 0; i < 3; i++) {
      await flushAgentSessionSync();
    }
    first.stop();

    assert.deepEqual(
      firstRunSent[0],
      ["s6", "s5", "s4", "s3", "s2", "s1"],
      "the whole corpus ships as one byte-budgeted batch"
    );
    const pendingAfterKill = source.pendingOutboxIds(key).sort();
    assert.deepEqual(
      pendingAfterKill,
      ["s1", "s2", "s3"],
      "echoed ids are cleared atomically; ONLY the un-echoed rows survive as pending"
    );

    advance(ACK_OMITTED_BACKOFF_MS + 1);
    const restartSent: string[][] = [];
    source.loadSyncedSessionIds.length = 0;
    const restarted = makeServiceWithIdentity(
      source,
      (batch) => {
        restartSent.push(batch.sessions.map((s) => s.externalSessionId));
        return Promise.resolve({ accepted: true as const });
      },
      TARGET
    );
    restarted.start();
    for (let i = 0; i < 8; i++) {
      await flushAgentSessionSync();
      restarted.refresh();
    }
    restarted.stop();

    const allRestartUploaded = new Set(restartSent.flat());
    for (const id of ["s1", "s2", "s3"]) {
      assert.ok(
        allRestartUploaded.has(id),
        `restart must re-upload un-acked session ${id}`
      );
    }
    for (const id of ["s4", "s5", "s6"]) {
      assert.ok(
        !allRestartUploaded.has(id),
        `restart must NOT re-upload already-acked session ${id}`
      );
    }
  });
});

test("goal stage 2: a failed durable ack-clear aborts ack processing — the row stays queued (budgets intact), re-sends, and clears on the re-ack", async () => {
  const TARGET = "target-clear-fail";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  class ClearFailingSyncSource extends FakeSyncSource {
    failClears = true;
    clearAttempts = 0;
    override clearOutboxEntries(
      sourceKey: string,
      ids: string[]
    ): OutboxClearResult | undefined | Promise<OutboxClearResult | undefined> {
      this.clearAttempts += 1;
      if (this.failClears) {
        throw new Error("db-host exited");
      }
      return super.clearOutboxEntries(sourceKey, ids);
    }
  }
  const source = new ClearFailingSyncSource([
    makeSyncedSession("s1", "2026-06-08T12:01:00.000Z"),
  ]);
  const sent: string[][] = [];
  const telemetry: { sync: SessionSyncBatchEvent[] } = { sync: [] };
  const service = makeServiceWithIdentity(
    source,
    (batch) => {
      const ids = batch.sessions.map((s) => s.externalSessionId);
      sent.push(ids);
      return Promise.resolve({
        accepted: true as const,
        acceptedSessionIds: ids,
      });
    },
    TARGET,
    telemetry
  );

  service.start();
  await service.whenSessionSyncSettled();
  assert.deepEqual(sent, [["s1"]], "the row was sent and acked once");
  assert.equal(source.clearAttempts, 1, "the ack attempted the durable clear");
  assert.deepEqual(
    source.pendingOutboxIds(key),
    ["s1"],
    "the failed clear leaves the row durably pending (never in-memory-acked past the ledger)"
  );
  assert.equal(
    service.getSyncProgress().pendingBackfillSessions,
    1,
    "ack processing aborted — the row is still queued"
  );
  assert.deepEqual(
    telemetry.sync
      .filter((event) => event.reason === SyncReason.AckClearFailed)
      .map((event) => event.outcome),
    [DesktopSyncBatchOutcome.Failure],
    "the failed durable clear emits exactly one ack_clear_failed Failure event"
  );
  assert.ok(
    !telemetry.sync.some(
      (event) => event.outcome === DesktopSyncBatchOutcome.Success
    ),
    "a batch whose clear never committed must NOT report a Success outcome"
  );

  source.failClears = false;
  service.refresh();
  await service.whenSessionSyncSettled();
  service.stop();

  assert.deepEqual(sent, [["s1"], ["s1"]], "the row re-sent exactly once");
  assert.deepEqual(
    source.pendingOutboxIds(key),
    [],
    "the re-ack's clear committed"
  );
  const progress = service.getSyncProgress();
  assert.equal(
    progress.deadLetteredSessions,
    0,
    "the clear failure burned no dead-letter budget"
  );
  assert.equal(progress.pendingBackfillSessions, 0, "the queue drained");
});

test("goal stage 2: a stop() racing the durable clear leaves the committed delete alone and reports NO success", async () => {
  const TARGET = "target-stop-race";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  class StopDuringClearSource extends FakeSyncSource {
    stopOnClear: (() => void) | null = null;
    override clearOutboxEntries(
      sourceKey: string,
      ids: string[]
    ): OutboxClearResult | undefined | Promise<OutboxClearResult | undefined> {
      this.stopOnClear?.();
      return super.clearOutboxEntries(sourceKey, ids);
    }
  }
  const source = new StopDuringClearSource([
    makeSyncedSession("s1", "2026-06-08T12:01:00.000Z"),
  ]);
  const telemetry: { sync: SessionSyncBatchEvent[] } = { sync: [] };
  const service = makeServiceWithIdentity(
    source,
    (batch) =>
      Promise.resolve({
        accepted: true as const,
        acceptedSessionIds: batch.sessions.map((s) => s.externalSessionId),
      }),
    TARGET,
    telemetry
  );
  source.stopOnClear = () => service.stop();

  service.start();
  await service.whenSessionSyncSettled();

  assert.deepEqual(
    source.pendingOutboxIds(key),
    [],
    "the durable delete still committed — those rows were genuinely acked"
  );
  assert.ok(
    !telemetry.sync.some(
      (event) => event.outcome === DesktopSyncBatchOutcome.Success
    ),
    "the superseded lifecycle must not report a Success batch outcome"
  );
});

test("goal stage 2: a row the echo keeps omitting burns a BOUNDED ack_omitted budget, then dead-letters recoverably", async () => {
  const TARGET = "target-ack-omitted";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const source = new FakeSyncSource([
    makeSyncedSession("s2", "2026-06-08T12:02:00.000Z"),
    makeSyncedSession("s1", "2026-06-08T12:01:00.000Z"),
  ]);
  const telemetry: { sync: SessionSyncBatchEvent[] } = { sync: [] };
  const sentBatches: string[][] = [];

  await runWithMockedNow(async ({ advance }) => {
    const service = makeServiceWithIdentity(
      source,
      (batch) => {
        sentBatches.push(batch.sessions.map((s) => s.externalSessionId));
        return Promise.resolve({
          accepted: true as const,
          acceptedSessionIds: batch.sessions
            .map((s) => s.externalSessionId)
            .filter((id) => id !== "s1"),
        });
      },
      TARGET,
      telemetry
    );

    service.start();
    for (
      let attempt = 0;
      attempt < MAX_CONSECUTIVE_ACK_OMITTED + 2;
      attempt++
    ) {
      await flushAgentSessionSync();
      advance(ACK_OMITTED_BACKOFF_MS + 1);
      service.refresh();
    }
    assert.equal(
      service.getSyncProgress().deadLetteredSessions,
      1,
      "the persistently omitted row dead-letters instead of retrying forever"
    );
    assert.deepEqual(
      sentBatches,
      [["s2", "s1"], ["s1"], ["s1"], ["s1"], ["s1"]],
      "the omitted row retries on a bounded budget, then stops"
    );
    service.stop();
  });

  const omitted = telemetry.sync.filter(
    (event) => event.reason === SyncReason.AckOmitted
  );
  assert.ok(
    omitted.length > 0,
    `the omission is reported under its own reason; saw ${JSON.stringify(
      telemetry.sync.map((e) => e.reason)
    )}`
  );
  assert.ok(
    omitted.some(
      (event) => event.outcome === DesktopSyncBatchOutcome.DeadLetter
    ),
    "budget exhaustion escalates the ack_omitted events to DeadLetter"
  );
  assert.deepEqual(
    source.pendingOutboxIds(key),
    [],
    "the acked neighbour cleared; the dead-lettered row is no longer pending"
  );
});

test("goal stage 2: a permanently omitted row's re-drive is BOUNDED by MAX_ACK_OMITTED_DEAD_LETTERS", () => {
  const MAX_DRIVE_STEPS = 40;
  const TARGET = "target-ack-omitted-terminal";
  const source = new FakeSyncSource([
    makeSyncedSession("s1", "2026-06-08T12:01:00.000Z"),
  ]);
  let s1Sends = 0;

  return runWithMockedNow(async ({ advance }) => {
    const service = makeServiceWithIdentity(
      source,
      (batch) => {
        for (const session of batch.sessions) {
          if (session.externalSessionId === "s1") {
            s1Sends++;
          }
        }
        return Promise.resolve({
          accepted: true as const,
          acceptedSessionIds: [],
        });
      },
      TARGET
    );

    service.start();
    for (let step = 0; step < MAX_DRIVE_STEPS; step++) {
      await flushAgentSessionSync();
      advance(DEAD_LETTER_RETRY_MAX_MS + ACK_OMITTED_BACKOFF_MS + 1);
      service.refresh();
    }
    service.stop();

    const boundedCeiling =
      MAX_CONSECUTIVE_ACK_OMITTED * (MAX_ACK_OMITTED_DEAD_LETTERS + 2);
    assert.ok(
      s1Sends > MAX_CONSECUTIVE_ACK_OMITTED,
      `the row IS re-driven while cycles remain, saw ${s1Sends} send(s)`
    );
    assert.ok(
      s1Sends <= boundedCeiling,
      `expected at most ${boundedCeiling} sends once the class goes terminal over ${MAX_DRIVE_STEPS} 24h+ steps, saw ${s1Sends}`
    );
  });
});

test("PR #4862 (codex-connector P1): EVERY chunk of a drained tail requests the acceptedSessionIds echo", async () => {
  const source = new FakeSyncSource([makeOversizedSession("oversized")]);
  const sent: AgentSessionSyncTransportPayload[] = [];
  const service = makeService(source, (batch) => {
    sent.push(batch);
    return Promise.resolve({
      accepted: true as const,
      acceptedSessionIds: batch.sessions.map((s) => s.externalSessionId),
    });
  });

  service.start();
  for (let tick = 0; tick < 6; tick++) {
    await flushAgentSessionSync();
    service.refresh();
  }
  service.stop();

  const tailChunks = sent.filter(
    (batch) => (batch.sessions[0]?.chunk?.index ?? 0) > 0
  );
  assert.ok(
    tailChunks.length > 0,
    "the oversized session must have produced at least one TAIL chunk"
  );
  assert.deepEqual(
    tailChunks.map((batch) => batch.wantsAcceptedSessionIds),
    tailChunks.map(() => true),
    "every drained tail chunk opts in to the row-level echo, exactly as the fresh-drain batch does"
  );
});

test("PR #4862 (codex-connector P1): a NON-final chunk accepted but omitted from the echo discards the tail instead of draining over the hole", async () => {
  const bigEvents = Array.from({ length: 12_000 }, (_, index) => ({
    externalEventId: `oversized-event-${index}`,
    eventType: "ToolUse",
    toolName: "Read",
    createdAt: "2026-06-08T12:00:00.000Z",
  }));
  const source = new FakeSyncSource([
    makeSyncedSession("oversized", "2026-06-08T12:00:00.000Z", bigEvents),
  ]);
  const attempts: number[] = [];
  let rejectedOnce = false;

  await runWithMockedNow(async ({ advance }) => {
    const service = makeService(source, (batch) => {
      const chunkIndex = batch.sessions[0]?.chunk?.index ?? 0;
      attempts.push(chunkIndex);
      if (!rejectedOnce && chunkIndex === 1) {
        rejectedOnce = true;
        return Promise.resolve({
          accepted: true as const,
          acceptedSessionIds: [],
        });
      }
      return Promise.resolve({
        accepted: true as const,
        acceptedSessionIds: batch.sessions.map((s) => s.externalSessionId),
      });
    });

    service.start();
    for (let tick = 0; tick < 10; tick++) {
      await flushAgentSessionSync();
      advance(ACK_OMITTED_BACKOFF_MS + 1);
      service.refresh();
    }
    service.stop();
  });

  assert.ok(rejectedOnce, "the interior-chunk omission must have fired");
  const rejectedAt = attempts.indexOf(1);
  const nextAfterRejection = attempts[rejectedAt + 1];
  assert.ok(
    nextAfterRejection !== undefined,
    "the session must be retried after the omitted interior chunk"
  );
  assert.equal(
    nextAfterRejection,
    0,
    "the first send after an unpersisted interior chunk restarts from chunk 0 (tail discarded), not a mid-tail resume over the hole"
  );
});

test("ISS-6202: an accepted ack that confirms ZERO rows emits no Success and advances no accepted work", async () => {
  const TARGET = "target-iss-6202-empty-echo";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const source = new FakeSyncSource([
    makeSyncedSession("s1", "2026-06-08T12:01:00.000Z"),
  ]);
  const telemetry: { sync: SessionSyncBatchEvent[] } = { sync: [] };
  const service = makeServiceWithIdentity(
    source,
    () => Promise.resolve({ accepted: true as const, acceptedSessionIds: [] }),
    TARGET,
    telemetry
  );

  service.start();
  await service.whenSessionSyncSettled();
  service.stop();

  assert.ok(
    !telemetry.sync.some(
      (event) => event.outcome === DesktopSyncBatchOutcome.Success
    ),
    "a batch the server confirmed nothing for must NOT report a Success outcome"
  );
  assert.deepEqual(
    telemetry.sync
      .filter((event) => event.reason === SyncReason.AckOmitted)
      .map((event) => event.outcome),
    [DesktopSyncBatchOutcome.Failure],
    "the omitted row still emits exactly one ack_omitted Failure event"
  );
  const omittedEvent = telemetry.sync.find(
    (event) => event.reason === SyncReason.AckOmitted
  );
  assert.ok(
    (omittedEvent?.payloadBytes ?? 0) > 0,
    `the zero-row echo's only event must still carry the POST's payloadBytes, saw ${omittedEvent?.payloadBytes}`
  );
  assert.equal(
    typeof omittedEvent?.latencyMs,
    "number",
    "the zero-row echo's only event must still carry the POST's round-trip latencyMs"
  );
  assert.deepEqual(
    batchCostCarrierCounts(telemetry.sync),
    { bytes: 1, latency: 1 },
    "the POST's bytes and round-trip latency are reported exactly once — never dropped, never double-counted"
  );
  assert.deepEqual(
    source.pendingOutboxIds(key),
    ["s1"],
    "nothing was durably cleared — the unconfirmed row is still owed to the cloud"
  );
});

test("ISS-6202 control: a fully-confirmed ack still reports Success", async () => {
  const TARGET = "target-iss-6202-full-echo";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const source = new FakeSyncSource([
    makeSyncedSession("s1", "2026-06-08T12:01:00.000Z"),
  ]);
  const telemetry: { sync: SessionSyncBatchEvent[] } = { sync: [] };
  const service = makeServiceWithIdentity(
    source,
    (batch) =>
      Promise.resolve({
        accepted: true as const,
        acceptedSessionIds: batch.sessions.map((s) => s.externalSessionId),
      }),
    TARGET,
    telemetry
  );

  service.start();
  await service.whenSessionSyncSettled();
  service.stop();

  assert.ok(
    telemetry.sync.some(
      (event) => event.outcome === DesktopSyncBatchOutcome.Success
    ),
    "a batch whose rows the server confirmed still reports Success"
  );
  assert.deepEqual(
    batchCostCarrierCounts(telemetry.sync),
    { bytes: 1, latency: 1 },
    "the POST's bytes and round-trip latency are reported exactly once — never dropped, never double-counted"
  );
  assert.deepEqual(
    source.pendingOutboxIds(key),
    [],
    "the confirmed row was durably cleared"
  );
});

test("ISS-6202 (whitlockk review): a PARTIAL echo carries the POST's bytes and latency EXACTLY once — on the Success, never on the omission too", async () => {
  const TARGET = "target-iss-6202-partial-echo";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const source = new FakeSyncSource([
    makeSyncedSession("s2", "2026-06-08T12:02:00.000Z"),
    makeSyncedSession("s1", "2026-06-08T12:01:00.000Z"),
  ]);
  const telemetry: { sync: SessionSyncBatchEvent[] } = { sync: [] };
  const service = makeServiceWithIdentity(
    source,
    (batch) =>
      Promise.resolve({
        accepted: true as const,
        acceptedSessionIds: batch.sessions
          .map((s) => s.externalSessionId)
          .filter((id) => id !== "s1"),
      }),
    TARGET,
    telemetry
  );

  service.start();
  await service.whenSessionSyncSettled();
  service.stop();

  const omittedEvent = telemetry.sync.find(
    (event) => event.reason === SyncReason.AckOmitted
  );
  assert.ok(
    omittedEvent,
    "the omitted row must still emit its ack_omitted event"
  );
  assert.equal(
    omittedEvent.payloadBytes,
    0,
    "a per-row omission alongside an acked row must NOT re-report the batch's bytes"
  );
  assert.equal(
    omittedEvent.latencyMs,
    undefined,
    "one round trip must not enter the latency distribution twice"
  );
  assert.deepEqual(
    batchCostCarrierCounts(telemetry.sync),
    { bytes: 1, latency: 1 },
    "the POST's bytes and round-trip latency are reported exactly once — never dropped, never double-counted"
  );
  assert.deepEqual(
    source.pendingOutboxIds(key),
    ["s1"],
    "only the confirmed row cleared"
  );
});

function batchCostCarrierCounts(events: SessionSyncBatchEvent[]): {
  bytes: number;
  latency: number;
} {
  return {
    bytes: events.filter((event) => event.payloadBytes > 0).length,
    latency: events.filter((event) => event.latencyMs !== undefined).length,
  };
}
