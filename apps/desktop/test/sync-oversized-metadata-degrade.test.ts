import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { JsonObject } from "@repo/api/src/types/common";
import { test } from "vitest";
import { SESSION_PAYLOAD_BYTE_CAP } from "../src/main/agent-sync/agent-session-sync-backoff-policy.js";
import type {
  AgentSessionSyncBatch,
  SyncedAgentSession,
} from "../src/main/agent-sync/agent-session-sync-contract.js";
import {
  boundSessionMetadataToBytes,
  chunkWithBoundedMetadata,
  METADATA_WITHHELD_KEYS_FIELD,
} from "../src/main/agent-sync/agent-session-sync-metadata.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  makeSessionWithLargeTiling,
  makeUnchunkableOversizedSession,
  settleSelfContinuedDrain,
} from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";
import { insertSqliteSession } from "./sqlite-session-fixtures.js";

const COMPUTE_TARGET = "compute-target-iss7997";
const OVERSIZED_ID = "s-iss7997-oversized";
const HEALTHY_ID = "s-iss7997-healthy";
const EVENT_COUNT = 12;

function oversizedMetadata(buckets = 8): JsonObject {
  const metadata: JsonObject = {};
  for (let key = 0; key < buckets; key++) {
    metadata[`bucket${key}`] = Array.from({ length: 100 }, () => {
      const row: Record<string, number> = {};
      for (let field = 0; field < 80; field++) {
        row[`f${field}`] = 1_234_567_890;
      }
      return row;
    });
  }
  return metadata;
}

function events(id: string, count = EVENT_COUNT): SyncedAgentSession["events"] {
  return Array.from({ length: count }, (_, index) => ({
    externalEventId: `${id}-event-${index}`,
    eventType: "ToolUse",
    toolName: "Read",
    createdAt: "2026-06-08T12:00:00.000Z",
  }));
}

async function captureBatches(
  sessions: SyncedAgentSession[],
  capabilities: { compression?: boolean; activityChunking?: boolean } = {}
): Promise<{ batches: AgentSessionSyncBatch[]; deadLettered: number }> {
  const source = new FakeSyncSource(sessions);
  const batches: AgentSessionSyncBatch[] = [];
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    isSyncCompressionSupported: () => capabilities.compression === true,
    isSyncActivityChunkingSupported: () =>
      capabilities.activityChunking === true,
    sendBatch: (batch) => {
      batches.push(batch);
      return Promise.resolve({ accepted: true as const });
    },
  });
  service.start();
  try {
    await settleSelfContinuedDrain(service);
    return {
      batches,
      deadLettered: service.getSyncProgress().deadLetteredSessions ?? 0,
    };
  } finally {
    service.stop();
  }
}

function shippedParts(
  batches: AgentSessionSyncBatch[],
  id: string
): SyncedAgentSession[] {
  return batches
    .flatMap((batch) => batch.sessions)
    .filter((session) => session.externalSessionId === id);
}

test("ISS-7997: a session whose metadata base exhausts the budget still reaches the cloud", async () => {
  const { batches } = await captureBatches([
    {
      ...makeSyncedSession(
        OVERSIZED_ID,
        "2026-06-08T12:00:00.000Z",
        events(OVERSIZED_ID)
      ),
      metadata: oversizedMetadata(),
    },
  ]);

  const shipped = shippedParts(batches, OVERSIZED_ID);
  assert.ok(
    shipped.length > 0,
    "the session never reached the cloud; a dead-lettered session is absent, not degraded"
  );
});

test("ISS-7997: the degraded delivery keeps the data that was never oversized", async () => {
  const { batches } = await captureBatches([
    {
      ...makeSyncedSession(
        OVERSIZED_ID,
        "2026-06-08T12:00:00.000Z",
        events(OVERSIZED_ID)
      ),
      metadata: oversizedMetadata(),
    },
  ]);

  const shipped = shippedParts(batches, OVERSIZED_ID);
  const deliveredEventIds = new Set(
    shipped.flatMap((part) => part.events.map((e) => e.externalEventId))
  );
  assert.deepEqual(
    [...deliveredEventIds].sort(),
    events(OVERSIZED_ID)
      .map((e) => e.externalEventId)
      .sort(),
    "every event must still arrive; they were never what exceeded the cap"
  );
  assert.equal(shipped[0].status, "completed");
  assert.deepEqual(shipped[0].tokenUsageByModel, [
    {
      model: "gpt-5",
      inputTokens: 10,
      outputTokens: 5,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      estimatedCostUsd: 0.001,
    },
  ]);
  const shippedMetadata = shipped[0].metadata as Record<string, unknown>;
  assert.ok(
    Object.hasOwn(shippedMetadata, "bucket0"),
    "the leading metadata key must survive; a degrade that keeps nothing is a strip"
  );
  assert.ok(
    !Object.hasOwn(shippedMetadata, "bucket7"),
    "a key the budget cannot fit must not ship"
  );
});

test("ISS-7997: the degrade drops only the oversized keys, never the small semantic ones", async () => {
  const { batches } = await captureBatches([
    {
      ...makeSyncedSession(
        OVERSIZED_ID,
        "2026-06-08T12:00:00.000Z",
        events(OVERSIZED_ID)
      ),
      metadata: {
        usageExtras: { web_search_requests: 7 },
        ...oversizedMetadata(),
        entrypoint: "cli",
        permissionMode: "acceptEdits",
      },
    },
  ]);

  const shipped = shippedParts(batches, OVERSIZED_ID);
  assert.ok(shipped.length > 0, "the session must reach the cloud");
  const metadata = shipped[0].metadata as Record<string, unknown>;
  assert.deepEqual(
    metadata.usageExtras,
    { web_search_requests: 7 },
    "cost is priced from usageExtras; dropping it understates a dollar figure"
  );
  assert.equal(metadata.entrypoint, "cli");
  assert.equal(metadata.permissionMode, "acceptEdits");
  assert.ok(
    Object.hasOwn(metadata, "humanTurnTimestamps"),
    "the heatmap treats humanTurnTimestamps as authoritative when present"
  );
  assert.ok(
    Object.hasOwn(metadata, "agentTurnTimestamps"),
    "ISS-9864: the agent key rides the degraded blob the same way"
  );
  assert.ok(
    !Object.hasOwn(metadata, "bucket7"),
    "the oversized keys ARE still dropped; this is a degrade, not a no-op"
  );
});

test("ISS-7997: a session whose metadata already fits ships it untouched", async () => {
  const { batches } = await captureBatches([
    {
      ...makeSyncedSession(
        HEALTHY_ID,
        "2026-06-08T12:00:00.000Z",
        events(HEALTHY_ID)
      ),
      metadata: { turnCount: 42, costUsd: 1.25, toolCalls: 7 },
    },
  ]);

  const shipped = shippedParts(batches, HEALTHY_ID);
  assert.equal(shipped.length, 1, "a fitting session must not be chunked");
  assert.deepEqual(shipped[0].metadata, {
    turnCount: 42,
    costUsd: 1.25,
    toolCalls: 7,
    humanTurnTimestamps: [],
    agentTurnTimestamps: [],
  });
});

test("ISS-7997: a base oversized for reasons metadata cannot fix still dead-letters", async () => {
  const { batches, deadLettered } = await captureBatches([
    makeUnchunkableOversizedSession(
      "s-iss7997-unchunkable",
      "2026-06-08T12:00:00.000Z"
    ),
  ]);

  assert.equal(shippedParts(batches, "s-iss7997-unchunkable").length, 0);
  assert.equal(
    deadLettered,
    1,
    "an unshippable session must still be reported dead-lettered, not silently dropped"
  );
});

test("ISS-7997: the degrade holds on the gzip sizer, which is the path production takes", async () => {
  const session = {
    ...makeSyncedSession(
      OVERSIZED_ID,
      "2026-06-08T12:00:00.000Z",
      events(OVERSIZED_ID)
    ),
    metadata: oversizedMetadata(40),
  };

  const { batches } = await captureBatches([session], {
    compression: true,
    activityChunking: true,
  });

  const shipped = shippedParts(batches, OVERSIZED_ID);
  assert.ok(
    shipped.length > 0,
    "the session must reach the cloud under the negotiated gzip sizer too"
  );
  assert.ok(
    !Object.hasOwn(shipped[0].metadata as Record<string, unknown>, "bucket39"),
    "the gzip path must have degraded the blob, not shipped it whole"
  );
});

test("ISS-7997: an oversized tiling AND an oversized metadata blob both degrade", async () => {
  const { batches } = await captureBatches(
    [
      {
        ...makeSessionWithLargeTiling(OVERSIZED_ID),
        metadata: oversizedMetadata(),
      },
    ],
    { activityChunking: false }
  );

  const shipped = shippedParts(batches, OVERSIZED_ID);
  assert.ok(shipped.length > 0, "the session must still reach the cloud");
  assert.equal(
    shipped[0].activitySegmentRowsStripped,
    true,
    "the tiling strip must stay legible on a payload that was ALSO metadata-degraded"
  );
});

test("ISS-7997: a session with no metadata to degrade dead-letters exactly as before", async () => {
  const { batches, deadLettered } = await captureBatches([
    {
      ...makeUnchunkableOversizedSession(
        "s-iss7997-null-metadata",
        "2026-06-08T12:00:00.000Z"
      ),
      metadata: null,
    },
  ]);

  assert.equal(shippedParts(batches, "s-iss7997-null-metadata").length, 0);
  assert.equal(deadLettered, 1);
});

test("ISS-7997: boundSessionMetadataToBytes returns a null blob untouched", () => {
  assert.equal(boundSessionMetadataToBytes(null, 0), null);
});

test("ISS-7997: the pre-hydrate oversize probe no longer discards a degradable blob", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss7997-preflight-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "api",
    now: () => "2026-06-07T12:00:00.000Z",
  });

  try {
    await insertSqliteSession(db, "metadata-oversized", {
      metadata: JSON.stringify(oversizedMetadata()),
    });

    const oversized = await db.syncSource.findLocallyOversizedSessions?.(
      ["metadata-oversized"],
      SESSION_PAYLOAD_BYTE_CAP
    );

    assert.deepEqual(oversized, []);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-7997: boundSessionMetadataToBytes keeps leading keys and skips an unfittable one", () => {
  const bounded = boundSessionMetadataToBytes(
    {
      first: 1,
      second: "x".repeat(400),
      third: 3,
    },
    64
  );

  assert.deepEqual(bounded, { first: 1, third: 3 });
});

test("ISS-7997: boundSessionMetadataToBytes leaves a blob that already fits byte-identical", () => {
  const blob = { turnCount: 42, nested: { a: [1, 2, 3] } };

  assert.deepEqual(boundSessionMetadataToBytes(blob, 4096), blob);
});

function block(n: number): number[] {
  return Array.from({ length: n }, () => 1_234_567_890);
}

const STEP_FIXTURE_UPDATED_AT = "2026-06-08T12:00:00.000Z";

const serializedBytes = (value: unknown): number =>
  Buffer.byteLength(JSON.stringify(value));

test("ISS-7997: a failed candidate steps to the next distinct retained subset, not to half the budget", () => {
  const metadata = {
    wide: block(54),
    n1: block(5),
    n2: block(5),
    n3: block(5),
    n4: block(5),
    n5: block(5),
  };
  const acceptCapBytes = serializedBytes({
    wide: metadata.wide,
    n1: metadata.n1,
    n2: metadata.n2,
    n3: metadata.n3,
  });
  const attempted: number[] = [];
  const session: SyncedAgentSession = {
    ...makeSyncedSession("s-iss7997-step", STEP_FIXTURE_UPDATED_AT),
    metadata,
  };

  const chunks = chunkWithBoundedMetadata(
    session,
    serializedBytes(metadata),
    (candidate) => {
      const bytes = serializedBytes(candidate.metadata);
      attempted.push(bytes);
      return bytes <= acceptCapBytes ? [candidate] : [];
    }
  );

  assert.ok(attempted.length > 1, "the first candidate must be rejected");
  assert.deepEqual(chunks?.[0]?.metadata, {
    wide: metadata.wide,
    n1: metadata.n1,
    n2: metadata.n2,
    n3: metadata.n3,
  });
  assert.equal(new Set(attempted).size, attempted.length);
});

test("ISS-7997: the degrade search is bounded and dead-letters rather than spinning", () => {
  const metadata = { a: block(20), b: block(15), c: block(10), d: block(5) };
  const session: SyncedAgentSession = {
    ...makeSyncedSession("s-iss7997-bounded", STEP_FIXTURE_UPDATED_AT),
    metadata,
  };
  let attempts = 0;

  const chunks = chunkWithBoundedMetadata(
    session,
    serializedBytes(metadata),
    () => {
      attempts += 1;
      return [];
    }
  );

  assert.equal(chunks, null);
  assert.ok(
    attempts <= Object.keys(metadata).length * 4 + 1,
    `degrade search ran ${attempts} attempts`
  );
});

test("ISS-8641: the degraded delivery NAMES the metadata keys it withheld", async () => {
  const { batches } = await captureBatches([
    {
      ...makeSyncedSession(
        OVERSIZED_ID,
        "2026-06-08T12:00:00.000Z",
        events(OVERSIZED_ID)
      ),
      metadata: oversizedMetadata(),
    },
  ]);

  const shipped = shippedParts(batches, OVERSIZED_ID);
  const shippedMetadata = shipped[0].metadata as Record<string, unknown>;
  const declared = shipped[0].metadataWithheldKeys;
  assert.ok(
    Array.isArray(declared) && declared.length > 0,
    "a degraded delivery must declare the keys it withheld"
  );
  assert.deepEqual(
    [...declared].sort(),
    Object.keys(oversizedMetadata())
      .filter((key) => !Object.hasOwn(shippedMetadata, key))
      .sort(),
    "the declaration must be exactly the keys present locally and absent on the wire"
  );
  assert.deepEqual(
    declared.filter((key) => Object.hasOwn(shippedMetadata, key)),
    [],
    "no shipped key may also be declared withheld"
  );
});

test("ISS-8641: every chunk of a degraded session carries the declaration", async () => {
  const { batches } = await captureBatches([
    {
      ...makeSyncedSession(
        OVERSIZED_ID,
        "2026-06-08T12:00:00.000Z",
        events(OVERSIZED_ID)
      ),
      metadata: oversizedMetadata(),
      events: events(OVERSIZED_ID, 4000),
    },
  ]);

  const shipped = shippedParts(batches, OVERSIZED_ID);
  assert.ok(shipped.length > 1, "the fixture must actually have split");
  for (const part of shipped) {
    assert.ok(
      Array.isArray(part.metadataWithheldKeys) &&
        part.metadataWithheldKeys.length > 0,
      "every chunk of a degraded session must carry the declaration"
    );
  }
});

test("ISS-8641: a session that ships its metadata whole declares nothing", async () => {
  const { batches } = await captureBatches([
    {
      ...makeSyncedSession(
        HEALTHY_ID,
        "2026-06-08T12:00:00.000Z",
        events(HEALTHY_ID)
      ),
      metadata: { entrypoint: 1 },
    },
  ]);

  const shipped = shippedParts(batches, HEALTHY_ID);
  assert.equal(shipped.length, 1);
  assert.equal(
    (shipped[0].metadata as Record<string, unknown>).entrypoint,
    1,
    "an undegraded blob ships its keys untouched"
  );
  assert.ok(
    !Object.hasOwn(shipped[0], "metadataWithheldKeys"),
    "an undegraded payload must OMIT the field, not send [] or null"
  );
});

function protoMetadataBlob(): Record<string, unknown> {
  return JSON.parse('{"__proto__":{"a":1},"version":"x"}');
}

const PROTO_BLOB_BYTES = 35;
const PROTO_FIRST_ENTRY_BYTES = 21;

test("ISS-8883: boundSessionMetadataToBytes keeps a computed __proto__ key as an own key", () => {
  const blob = protoMetadataBlob();
  assert.equal(Buffer.byteLength(JSON.stringify(blob)), PROTO_BLOB_BYTES);

  const bounded = boundSessionMetadataToBytes(
    blob as SyncedAgentSession["metadata"],
    PROTO_BLOB_BYTES
  ) as Record<string, unknown>;

  assert.deepEqual(Object.keys(bounded), ["__proto__", "version"]);
  // biome-ignore lint/suspicious/noProto: ISS-8883 regression — the hostile key IS the subject under test
  assert.deepEqual(bounded.__proto__, { a: 1 });
  assert.equal(bounded.a, undefined);
  assert.equal(Object.getPrototypeOf(bounded), Object.prototype);
  assert.equal(Buffer.byteLength(JSON.stringify(bounded)), PROTO_BLOB_BYTES);
});

test("ISS-8883: the byte accounting counts the __proto__ entry once it is really kept", () => {
  const blob = protoMetadataBlob();
  const bounded = boundSessionMetadataToBytes(
    blob as SyncedAgentSession["metadata"],
    PROTO_BLOB_BYTES - 1
  ) as Record<string, unknown>;

  assert.deepEqual(Object.keys(bounded), ["__proto__"]);
  assert.equal(
    Buffer.byteLength(JSON.stringify(bounded)),
    PROTO_FIRST_ENTRY_BYTES
  );

  const candidates: SyncedAgentSession[] = [];
  const chunks = chunkWithBoundedMetadata(
    {
      ...makeSyncedSession(
        HEALTHY_ID,
        "2026-06-08T12:00:00.000Z",
        events(HEALTHY_ID)
      ),
      metadata: blob as SyncedAgentSession["metadata"],
    },
    PROTO_BLOB_BYTES - 1,
    (candidate) => {
      candidates.push(candidate);
      return [candidate];
    }
  );

  assert.ok(chunks);
  assert.deepEqual(
    (candidates[0] as Record<string, unknown>)[METADATA_WITHHELD_KEYS_FIELD],
    ["version"]
  );
});
