import assert from "node:assert/strict";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { test } from "vitest";
import type { AgentSessionSyncBatch } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import {
  flushAgentSessionSync,
  makeOversizedSession,
  settleSelfContinuedDrain,
} from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const COMPUTE_TARGET = "compute-target-iss7516";

async function captureBatches(
  getDataSyncLevel?: () => DataSyncLevel
): Promise<AgentSessionSyncBatch[]> {
  const source = new FakeSyncSource([
    makeSyncedSession("s-iss7516", "2026-08-22T13:00:00.000Z"),
  ]);
  const batches: AgentSessionSyncBatch[] = [];
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    ...(getDataSyncLevel === undefined ? {} : { getDataSyncLevel }),
    sendBatch: (batch) => {
      batches.push(batch);
      return Promise.resolve({ accepted: true as const });
    },
  });
  service.start();
  try {
    await settleSelfContinuedDrain(service);
  } finally {
    service.stop();
  }
  return batches;
}

test("ISS-7516: a transcript-excluding level is stamped on the uploaded batch", async () => {
  const batches = await captureBatches(() => DataSyncLevel.Metadata);

  assert.ok(batches.length > 0, "no batch was uploaded; the corpus is empty");
  assert.equal(
    batches[0].dataSyncLevel,
    DataSyncLevel.Metadata,
    "the batch must carry the level, or the cloud cannot tell consent from lag"
  );
});

test("ISS-7516: the stamp reports the real level rather than a constant", async () => {
  const batches = await captureBatches(() => DataSyncLevel.Full);

  assert.equal(batches[0].dataSyncLevel, DataSyncLevel.Full);
});

test("ISS-7516: a caller that supplies no level sends no level", async () => {
  const batches = await captureBatches();

  assert.equal(batches[0].dataSyncLevel, undefined);
  assert.ok(
    !Object.hasOwn(batches[0], "dataSyncLevel"),
    "an absent level must omit the key, never serialize it as null"
  );
});

test("ISS-7516 (review cid 3840055932): EVERY chunk of a drained tail carries the level", async () => {
  const source = new FakeSyncSource([
    makeOversizedSession("oversized-iss7516"),
  ]);
  const batches: AgentSessionSyncBatch[] = [];
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    getDataSyncLevel: () => DataSyncLevel.Metadata,
    sendBatch: (batch) => {
      batches.push(batch);
      return Promise.resolve({
        accepted: true as const,
        acceptedSessionIds: batch.sessions.map((row) => row.externalSessionId),
      });
    },
  });
  service.start();
  try {
    for (let tick = 0; tick < 6; tick++) {
      await flushAgentSessionSync();
      service.refresh();
    }
  } finally {
    service.stop();
  }

  assert.ok(
    batches.length > 1,
    `expected the oversized session to chunk into more than one batch, saw ${batches.length}`
  );
  for (const [index, batch] of batches.entries()) {
    assert.equal(
      batch.dataSyncLevel,
      DataSyncLevel.Metadata,
      `chunk ${index} lost the level; only chunk 0 goes through buildBatch`
    );
  }
});

test("ISS-7775 (review: codex P1): a level change during prep defers the batch instead of posting it", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("s-iss7775-race", "2026-08-25T13:00:00.000Z"),
  ]);
  const batches: AgentSessionSyncBatch[] = [];
  let levelReads = 0;
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    getDataSyncLevel: () => {
      levelReads += 1;
      return levelReads <= 2 ? DataSyncLevel.Full : DataSyncLevel.Metadata;
    },
    sendBatch: (batch) => {
      batches.push(batch);
      return Promise.resolve({
        accepted: true as const,
        acceptedSessionIds: batch.sessions.map((row) => row.externalSessionId),
      });
    },
  });
  service.start();
  try {
    await flushAgentSessionSync();
    assert.equal(
      batches.length,
      0,
      "a batch prepared at `full` must not post after the user picked Metadata"
    );

    for (let tick = 0; tick < 6; tick++) {
      service.refresh();
      await flushAgentSessionSync();
    }
    assert.ok(
      batches.length > 0,
      "the deferred session must still reach the cloud on a later pass"
    );
    assert.equal(
      batches[0].dataSyncLevel,
      DataSyncLevel.Metadata,
      "it must ship under the CURRENT level, not the one it was prepared at"
    );
  } finally {
    service.stop();
  }
});

test("ISS-7775 (review: codex P1): a level change mid-drain discards the pinned chunk tail", async () => {
  const source = new FakeSyncSource([makeOversizedSession("oversized-7775")]);
  const batches: AgentSessionSyncBatch[] = [];
  let level: DataSyncLevel = DataSyncLevel.Full;
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    getDataSyncLevel: () => level,
    sendBatch: (batch) => {
      batches.push(batch);
      level = DataSyncLevel.Metadata;
      return Promise.resolve({
        accepted: true as const,
        acceptedSessionIds: batch.sessions.map((row) => row.externalSessionId),
      });
    },
  });
  service.start();
  try {
    for (let tick = 0; tick < 8; tick++) {
      await flushAgentSessionSync();
      service.refresh();
    }
  } finally {
    service.stop();
  }

  assert.ok(batches.length > 0, "no batch was uploaded; the corpus is empty");
  const fullAfterFirst = batches
    .slice(1)
    .filter((batch) => batch.dataSyncLevel === DataSyncLevel.Full);
  assert.deepEqual(
    fullAfterFirst,
    [],
    "a chunk pinned at `full` reached the wire after the user picked Metadata"
  );
});
