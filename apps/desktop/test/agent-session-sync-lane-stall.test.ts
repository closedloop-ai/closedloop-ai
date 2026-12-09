import assert from "node:assert/strict";
import { test } from "vitest";
import {
  MAX_CONSECUTIVE_VALIDATION_FAILED,
  SESSION_LANE_STALL_CEILING_MS,
  SESSION_LANE_STALL_RETRY_MS,
  VALIDATION_FAILED_BACKOFF_MS,
} from "../src/main/agent-sync/agent-session-sync-backoff-policy.js";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import { DesktopAgentSessionsAckReason } from "../src/main/cloud/cloud-protocol.js";
import {
  flushAgentSessionSync,
  makeServiceWithIdentity,
  runWithMockedNow,
} from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

test("ISS-7730: a lane-wide ingestion_failed defers with its budget intact and only dead-letters on the wall clock", async () => {
  const ATTEMPTS_INSIDE_CEILING = 8;
  const TARGET = "target-ingestion-retry";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const source = new FakeSyncSource([
    makeSyncedSession("ingest-retry", "2026-06-08T12:00:00.000Z"),
  ]);
  const outboxRowFor = (id: string) =>
    [...source.outbox.values()].find((r) => r.sourceKey === key && r.id === id);
  const service = makeServiceWithIdentity(
    source,
    async () => ({
      accepted: false,
      reason: DesktopAgentSessionsAckReason.IngestionFailed,
    }),
    TARGET
  );

  try {
    await runWithMockedNow(async ({ advance }) => {
      service.start();
      await flushAgentSessionSync();

      let row = outboxRowFor("ingest-retry");
      assert.equal(
        row?.status,
        "pending",
        "attempt 0 schedules a retry — the row stays pending, never dead-lettered"
      );
      assert.equal(
        row?.attemptCount,
        1,
        "first failure records attempt_count=1"
      );
      assert.equal(row?.reason, "ingestion_failed");
      assert.ok(
        row?.nextAttemptAt,
        "a deferred transient retry stamps a next_attempt_at backoff deadline"
      );

      const stalledSince = row?.laneStalledSince;
      assert.ok(
        stalledSince,
        "the first lane-wide failure stamps the durable stall clock"
      );

      for (let attempt = 2; attempt <= ATTEMPTS_INSIDE_CEILING; attempt += 1) {
        const deferredUntilMs = Date.parse(row?.nextAttemptAt ?? "");
        assert.ok(
          Number.isFinite(deferredUntilMs),
          "every deferral writes a readable deadline to advance to"
        );
        advance(deferredUntilMs - Date.now() + 1);
        service.refresh();
        await flushAgentSessionSync();
        row = outboxRowFor("ingest-retry");
        assert.equal(
          row?.status,
          "pending",
          `attempt ${attempt} still retries — a 5xx never exhausts a row budget`
        );
        assert.equal(
          row?.attemptCount,
          attempt,
          `attempt_count grows to ${attempt} as evidence, not as a budget`
        );
        assert.equal(
          row?.laneStalledSince,
          stalledSince,
          "the stall clock marks the START of the run and must not restart"
        );
      }

      advance(SESSION_LANE_STALL_CEILING_MS + 1);
      service.refresh();
      await flushAgentSessionSync();
    });
  } finally {
    service.stop();
  }

  const finalRow = outboxRowFor("ingest-retry");
  assert.equal(
    finalRow?.status,
    "dead_lettered",
    "the wall-clock ceiling keeps invariant 5's terminal path reachable"
  );
  assert.equal(
    finalRow?.attemptCount,
    ATTEMPTS_INSIDE_CEILING + 1,
    "the dead-lettered row records the real attempt tally, not a misleading 0"
  );
  assert.equal(
    finalRow?.reason,
    "ingestion_failed_lane_stalled",
    "a wall-clock abandonment is distinguishable from a row still deferring"
  );
});

test("ISS-7730: a row-attributable rejection still burns its own budget, and ends the lane-wide stall run", async () => {
  const TARGET = "target-row-attributable";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const source = new FakeSyncSource([
    makeSyncedSession("row-bad", "2026-06-08T12:00:00.000Z"),
  ]);
  const rowFor = () =>
    [...source.outbox.values()].find(
      (r) => r.sourceKey === key && r.id === "row-bad"
    );
  let laneWide = true;
  const service = makeServiceWithIdentity(
    source,
    async () => ({
      accepted: false,
      reason: laneWide
        ? DesktopAgentSessionsAckReason.IngestionFailed
        : DesktopAgentSessionsAckReason.ValidationFailed,
    }),
    TARGET
  );

  try {
    await runWithMockedNow(async ({ advance }) => {
      service.start();
      await flushAgentSessionSync();
      assert.ok(
        rowFor()?.laneStalledSince,
        "the lane-wide 5xx stamped a durable stall clock"
      );

      laneWide = false;
      advance(SESSION_LANE_STALL_RETRY_MS + 1);
      service.refresh();
      await flushAgentSessionSync();
      assert.equal(
        rowFor()?.laneStalledSince,
        null,
        "a verdict about the row proves the lane answered — the stall run ends"
      );
      assert.equal(
        rowFor()?.status,
        "pending",
        "one validation failure is not the whole validation budget"
      );

      for (let i = 1; i < MAX_CONSECUTIVE_VALIDATION_FAILED; i += 1) {
        advance(VALIDATION_FAILED_BACKOFF_MS + 1);
        service.refresh();
        await flushAgentSessionSync();
      }
    });
  } finally {
    service.stop();
  }

  assert.equal(
    rowFor()?.status,
    "dead_lettered",
    "the row-attributable budget still reaches its terminal path — ISS-7730 exempted only the lane-wide class"
  );
  assert.equal(
    rowFor()?.laneStalledSince,
    null,
    "the abandoned row was not blamed on a lane-wide stall"
  );
});

test("ISS-7730: a cold restart mid-outage rehydrates the backoff deadline AND the lane-stall clock (no immediate retry, no clock reset)", async () => {
  const TARGET = "target-resume-backoff";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const source = new FakeSyncSource([
    makeSyncedSession("backing-off", "2026-06-08T12:03:00.000Z"),
  ]);
  source.seedSyncState(key, {
    observedTopUpdatedAt: "2026-06-08T12:03:00.000Z",
    observedIdsAtTopUpdatedAt: ["backing-off"],
  });

  const acked: string[][] = [];
  const service = makeServiceWithIdentity(
    source,
    (batch) => {
      acked.push(batch.sessions.map((s) => s.externalSessionId));
      return Promise.resolve({
        accepted: false as const,
        reason: DesktopAgentSessionsAckReason.IngestionFailed,
      });
    },
    TARGET
  );

  try {
    await runWithMockedNow(async ({ advance }) => {
      const deadlineIso = new Date(
        Date.now() + SESSION_LANE_STALL_RETRY_MS
      ).toISOString();
      const stalledSinceIso = new Date(
        Date.now() - SESSION_LANE_STALL_CEILING_MS + SESSION_LANE_STALL_RETRY_MS
      ).toISOString();
      source.recordOutboxRetry(
        key,
        "backing-off",
        4,
        deadlineIso,
        "ingestion_failed",
        stalledSinceIso
      );

      service.start();
      await flushAgentSessionSync();

      assert.deepEqual(
        acked,
        [],
        "a resumed mid-backoff row is not retried before its persisted next_attempt_at"
      );

      advance(SESSION_LANE_STALL_RETRY_MS + 1);
      service.refresh();
      await flushAgentSessionSync();

      assert.deepEqual(
        acked,
        [["backing-off"]],
        "exactly one retry fires once the persisted deadline elapses"
      );
    });
  } finally {
    service.stop();
  }

  const finalRow = [...source.outbox.values()].find(
    (r) => r.sourceKey === key && r.id === "backing-off"
  );
  assert.equal(
    finalRow?.status,
    "dead_lettered",
    "the rehydrated stall clock + one more failure crosses the ceiling — proving the clock was NOT restarted on resume"
  );
  assert.equal(
    finalRow?.attemptCount,
    5,
    "the dead-lettered row records the rehydrated tally (4) plus this attempt"
  );
  assert.equal(
    finalRow?.reason,
    "ingestion_failed_lane_stalled",
    "the abandonment names the wall-clock stall, not a spent budget"
  );
});

test("ISS-8605: an intermediary ack_timeout does NOT end the lane-wide stall run", () => {
  const TARGET = "target-ack-timeout-clears";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const source = new FakeSyncSource([
    makeSyncedSession("timed-out", "2026-06-08T12:00:00.000Z"),
  ]);
  const rowFor = () =>
    [...source.outbox.values()].find(
      (r) => r.sourceKey === key && r.id === "timed-out"
    );
  let laneWide = true;
  const service = makeServiceWithIdentity(
    source,
    () =>
      Promise.resolve({
        accepted: false as const,
        reason: laneWide
          ? DesktopAgentSessionsAckReason.IngestionFailed
          : DesktopAgentSessionsAckReason.AckTimeout,
      }),
    TARGET
  );

  return runWithMockedNow(async ({ advance }) => {
    try {
      service.start();
      await flushAgentSessionSync();
      const stampedAt = rowFor()?.laneStalledSince;
      assert.ok(stampedAt, "the lane-wide 5xx stamped a durable stall clock");

      laneWide = false;
      advance(SESSION_LANE_STALL_RETRY_MS + 1);
      service.refresh();
      await flushAgentSessionSync();

      assert.equal(
        rowFor()?.laneStalledSince,
        stampedAt,
        "a 408 no server emitted proves nothing about the lane — the run keeps its ORIGINAL start"
      );
    } finally {
      service.stop();
    }
  });
});
