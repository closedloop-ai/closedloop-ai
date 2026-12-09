import assert from "node:assert/strict";
import { SyncLane, SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { test } from "vitest";
import type { SyncLaneBatchEvent } from "../src/main/agent-sync/sync-lane-cloud-health.js";
import { DesktopSyncBatchOutcome } from "../src/main/telemetry/app-otel-runtime.js";
import { TranscriptSyncClientError } from "../src/main/transcript/desktop-transcripts-client.js";
import { TRANSCRIPT_LANE_STALL_CEILING_MS } from "../src/main/transcript-sync/transcript-sync-types.js";
import {
  failAfterTranscriptPlan,
  fakeExecutor,
  fakeStore,
  fingerprint,
  makeService,
  NOW,
} from "./helpers/transcript-sync-fixtures.js";

test("ISS-9884: crossing the lane-wide WALL CLOCK dead-letters with environment_unavailable", async () => {
  const executor = fakeExecutor({
    syncFile: () => {
      throw new TranscriptSyncClientError("bucket unavailable", 503);
    },
    skipAck: true,
  });
  const store = fakeStore([
    fingerprint({
      retryCount: 0,
      laneStalledSince: new Date(
        Date.parse(NOW) - TRANSCRIPT_LANE_STALL_CEILING_MS - 1
      ).toISOString(),
    }),
  ]);
  const { service } = makeService({ store, executor });

  await service.drainOnce();

  assert.deepEqual(
    executor.skipNotifications.map((notification) => notification.reason),
    [TranscriptSkipReason.EnvironmentUnavailable],
    "the cloud is told the environment gave up, not that this file exhausted its retries"
  );
  assert.equal(store.failures[0].dead, true);
  assert.equal(
    store.failures[0].terminalSkipReason,
    TranscriptSkipReason.TooLarge,
    "and the local row records what the cloud recorded, so the desktop's own list agrees with it"
  );
});

test("ISS-9884: the consecutive-failure LADDER still emits retries_exhausted", async () => {
  const executor = fakeExecutor({
    syncFile: failAfterTranscriptPlan(new Error("still failing")),
    skipAck: true,
  });
  const store = fakeStore([fingerprint({ retryCount: 4 })]);
  const { service } = makeService({ store, executor });

  await service.drainOnce();

  assert.deepEqual(
    executor.skipNotifications.map((notification) => notification.reason),
    [TranscriptSkipReason.RetriesExhausted]
  );
  assert.equal(
    store.failures[0].terminalSkipReason,
    TranscriptSkipReason.TooLarge
  );
});

test("ISS-9884: a lane-wide failure INSIDE the ceiling records no terminal reason", async () => {
  const executor = fakeExecutor({
    syncFile: () => {
      throw new TranscriptSyncClientError("bucket unavailable", 503);
    },
    skipAck: true,
  });
  const store = fakeStore([
    fingerprint({
      retryCount: 0,
      laneStalledSince: new Date(Date.parse(NOW) - 60_000).toISOString(),
    }),
  ]);
  const { service } = makeService({ store, executor });

  await service.drainOnce();

  assert.equal(store.failures[0].dead, false);
  assert.equal(store.failures[0].terminalSkipReason, null);
  assert.equal(executor.skipNotifications.length, 0);
});

async function drainCapturingArchiveEvents(input: {
  laneStalledSince: string;
  skipReason?: TranscriptSkipReason;
}): Promise<SyncLaneBatchEvent[]> {
  const events: SyncLaneBatchEvent[] = [];
  const { service } = makeService({
    store: fakeStore([
      fingerprint({ retryCount: 0, laneStalledSince: input.laneStalledSince }),
    ]),
    executor: fakeExecutor({
      syncFile: () => {
        throw new TranscriptSyncClientError("bucket unavailable", 503);
      },
      skipAck: true,
      skipReason: input.skipReason,
    }),
    emitSyncBatch: (event) => events.push(event),
  });
  await service.drainOnce();
  return events.filter((event) => event.lane === SyncLane.TranscriptArchive);
}

test("ISS-9884: a wall-clock dead letter reports lane_gave_up, not the transport error", async () => {
  const events = await drainCapturingArchiveEvents({
    laneStalledSince: new Date(
      Date.parse(NOW) - TRANSCRIPT_LANE_STALL_CEILING_MS - 1
    ).toISOString(),
    skipReason: TranscriptSkipReason.EnvironmentUnavailable,
  });

  assert.deepEqual(events, [
    {
      lane: SyncLane.TranscriptArchive,
      outcome: DesktopSyncBatchOutcome.DeadLetter,
      reason: SyncReason.LaneGaveUp,
    },
  ]);
});

test("ISS-9884: the same 503 inside the ceiling keeps the server's status reason", async () => {
  const events = await drainCapturingArchiveEvents({
    laneStalledSince: new Date(Date.parse(NOW) - 60_000).toISOString(),
    skipReason: TranscriptSkipReason.EnvironmentUnavailable,
  });

  assert.deepEqual(events, [
    {
      lane: SyncLane.TranscriptArchive,
      outcome: DesktopSyncBatchOutcome.Failure,
      reason: SyncReason.IngestionFailed,
    },
  ]);
});
