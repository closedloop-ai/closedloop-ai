import assert from "node:assert/strict";
import { test } from "vitest";
import type { TranscriptFailureInput } from "../src/main/database/transcript-sync-settle.js";
import type { TranscriptSyncStore } from "../src/main/database/transcript-sync-store.js";
import { TranscriptSyncClientError } from "../src/main/transcript/desktop-transcripts-client.js";
import {
  type TranscriptSyncExecutor,
  type TranscriptSyncFileOptions,
  TranscriptSyncRevokedError,
} from "../src/main/transcript-sync/transcript-sync-executor.js";
import { TranscriptSyncService } from "../src/main/transcript-sync/transcript-sync-service.js";
import {
  TRANSCRIPT_OVERSIZED_DEAD_LETTER_PREFIX,
  type TranscriptFingerprint,
} from "../src/main/transcript-sync/transcript-sync-types.js";
import {
  emptyTranscriptStatusCounts,
  TranscriptEgressGate,
} from "../src/shared/transcript-sync-status-contract.js";
import {
  failAfterTranscriptPlan,
  fakeExecutor,
} from "./helpers/transcript-sync-fixtures.js";

const NOW = "2026-07-09T00:00:00.000Z";
const SESSION = "sess";
const FILE_KEY = "main";
const FORCE_SYNC_MAX_WINDOWS = 8;

function fingerprint(
  overrides: Partial<TranscriptFingerprint> = {}
): TranscriptFingerprint {
  return {
    externalSessionId: SESSION,
    fileKey: FILE_KEY,
    sourceHarness: "claude",
    sourcePath: "/p/sess.jsonl",
    sourcePathHash: "h",
    lastMtimeMs: 1,
    lastSize: 10,
    syncedByteOffset: 0,
    syncedSha256: null,
    storedEtag: null,
    syncedComputeTargetId: null,
    status: "queued",
    syncClass: "live",
    retryCount: 0,
    missingSourceCount: 0,
    nextAttemptAt: null,
    lastError: null,
    laneStalledSince: null,
    ...overrides,
  };
}

type ForceFakeStore = TranscriptSyncStore & {
  fingerprints: Map<string, TranscriptFingerprint>;
  revived: Array<{ externalSessionId: string; fileKey: string }>;
  reviveCount: number;
  failures: TranscriptFailureInput[];
  revokedRequeues: string[];
};

function forceFakeStore(): ForceFakeStore {
  const store = {
    fingerprints: new Map<string, TranscriptFingerprint>(),
    revived: [] as Array<{ externalSessionId: string; fileKey: string }>,
    reviveCount: 0,
    failures: [] as TranscriptFailureInput[],
    revokedRequeues: [] as string[],
    get: (externalSessionId: string, fileKey: string) =>
      Promise.resolve(
        store.fingerprints.get(`${externalSessionId}:${fileKey}`) ?? null
      ),
    reviveForForcedSync: (input: {
      externalSessionId: string;
      fileKey: string;
      now: string;
    }) => {
      store.revived.push({
        externalSessionId: input.externalSessionId,
        fileKey: input.fileKey,
      });
      return Promise.resolve(store.reviveCount);
    },
    recordFailure: (input: TranscriptFailureInput) => {
      store.failures.push(input);
      return Promise.resolve();
    },
    listRecent: () => Promise.resolve([]),
    statusCounts: () => Promise.resolve(emptyTranscriptStatusCounts()),
    listReady: () => Promise.resolve([]),
    observe: (input: unknown) =>
      Promise.resolve(fingerprint(input as Partial<TranscriptFingerprint>)),
    markUploading: () => Promise.resolve(true),
    markIdle: () => Promise.resolve(),
    markDead: () => Promise.resolve(),
    recordUploaded: () => Promise.resolve(),
    requeueExpiredUploadLeases: () => Promise.resolve(0),
    requeueRevoked: (externalSessionId: string, fileKey: string) => {
      store.revokedRequeues.push(`${externalSessionId}:${fileKey}`);
      return Promise.resolve(1);
    },
    loadLaneGiveUp: () => Promise.resolve(null),
    recordLaneGiveUp: () => Promise.resolve(),
    reviveEnvironmentUnavailableDeadLetters: () => Promise.resolve(0),
  };
  return store as unknown as ForceFakeStore;
}

function forceFakeExecutor(
  syncFile: TranscriptSyncExecutor["syncFile"]
): TranscriptSyncExecutor {
  return fakeExecutor({ syncFile });
}

type ForceServiceOverrides = {
  store?: ForceFakeStore;
  executor?: TranscriptSyncExecutor;
  enabled?: boolean;
  online?: boolean;
  tierAllowed?: boolean;
};

function makeForceService(overrides: ForceServiceOverrides = {}) {
  const store = overrides.store ?? forceFakeStore();
  const executor =
    overrides.executor ??
    forceFakeExecutor(() => Promise.resolve({ kind: "noop" as const }));
  const service = new TranscriptSyncService({
    getStore: () => store,
    buildExecutor: () => executor,
    discover: () => [],
    isEnabled: () => overrides.enabled ?? true,
    isOnline: () => overrides.online ?? true,
    getCloudSyncTierGate: () =>
      (overrides.tierAllowed ?? true)
        ? TranscriptEgressGate.Allowed
        : TranscriptEgressGate.Denied,
    resolveTrustedTranscriptPath: (path) => path,
    statFile: () => Promise.resolve({ size: 10, mtimeMs: 1 }),
    now: () => NOW,
    concurrency: 2,
  });
  return { service, store };
}

test("FEA-3489: forceSyncOversized revives the dead row and uploads it past the cap", async () => {
  const store = forceFakeStore();
  store.reviveCount = 1;
  store.fingerprints.set(
    `${SESSION}:${FILE_KEY}`,
    fingerprint({ status: "queued", retryCount: 0 })
  );
  const bypassSeen: Array<boolean | undefined> = [];
  const executor = forceFakeExecutor(
    (_fp: TranscriptFingerprint, options?: TranscriptSyncFileOptions) => {
      bypassSeen.push(options?.bypassSizeCap);
      return Promise.resolve({ kind: "uploaded" as const, caughtUp: true });
    }
  );
  const { service } = makeForceService({ store, executor });

  const result = await service.forceSyncOversized(SESSION, FILE_KEY);

  assert.deepEqual(result, { kind: "uploaded", caughtUp: true });
  assert.deepEqual(store.revived, [
    { externalSessionId: SESSION, fileKey: FILE_KEY },
  ]);
  assert.deepEqual(bypassSeen, [true]);
  assert.equal(store.failures.length, 0);
});

test("FEA-3489: forceSyncOversized continues bypass windows until caught up (partial upload not re-dead-lettered)", async () => {
  const store = forceFakeStore();
  store.reviveCount = 1;
  store.fingerprints.set(
    `${SESSION}:${FILE_KEY}`,
    fingerprint({ status: "queued", retryCount: 0 })
  );
  const bypassSeen: Array<boolean | undefined> = [];
  let calls = 0;
  const executor = forceFakeExecutor(
    (_fp: TranscriptFingerprint, options?: TranscriptSyncFileOptions) => {
      bypassSeen.push(options?.bypassSizeCap);
      calls += 1;
      return Promise.resolve({
        kind: "uploaded" as const,
        caughtUp: calls >= 2,
      });
    }
  );
  const { service } = makeForceService({ store, executor });

  const result = await service.forceSyncOversized(SESSION, FILE_KEY);

  assert.deepEqual(result, { kind: "uploaded", caughtUp: true });
  assert.deepEqual(bypassSeen, [true, true]);
});

test("ISS-8138: forceSyncOversized hands off after exactly eight incomplete windows", async () => {
  const store = forceFakeStore();
  store.reviveCount = 1;
  store.fingerprints.set(
    `${SESSION}:${FILE_KEY}`,
    fingerprint({ status: "queued" })
  );
  let calls = 0;
  const executor = forceFakeExecutor(() => {
    calls += 1;
    return Promise.resolve({ kind: "uploaded" as const, caughtUp: false });
  });
  const { service } = makeForceService({ store, executor });

  const result = await service.forceSyncOversized(SESSION, FILE_KEY);

  assert.deepEqual(result, { kind: "uploaded", caughtUp: false });
  assert.equal(calls, FORCE_SYNC_MAX_WINDOWS);
});

test("ISS-8138: forceSyncOversized reports notFound when the revived row vanishes before re-read", async () => {
  const store = forceFakeStore();
  store.reviveCount = 1;
  let calls = 0;
  const executor = forceFakeExecutor(() => {
    calls += 1;
    return Promise.resolve({ kind: "noop" as const });
  });
  const { service } = makeForceService({ store, executor });

  const result = await service.forceSyncOversized(SESSION, FILE_KEY);

  assert.deepEqual(result, { kind: "notFound" });
  assert.equal(calls, 0, "a vanished row must never reach the executor");
});

test("ISS-8138: forceSyncOversized hands off when the row vanishes after one window", async () => {
  const store = forceFakeStore();
  store.reviveCount = 1;
  const row = fingerprint({ status: "queued" });
  let reads = 0;
  store.get = () => {
    reads += 1;
    return Promise.resolve(reads === 1 ? row : null);
  };
  let calls = 0;
  const executor = forceFakeExecutor(() => {
    calls += 1;
    return Promise.resolve({ kind: "uploaded" as const, caughtUp: false });
  });
  const { service } = makeForceService({ store, executor });

  const result = await service.forceSyncOversized(SESSION, FILE_KEY);

  assert.deepEqual(result, { kind: "uploaded", caughtUp: false });
  assert.equal(calls, 1, "the vanished row must not loop on a stale snapshot");
});

test("FEA-3489: forceSyncOversized reports notFound when there is no dead row", async () => {
  const store = forceFakeStore();
  store.reviveCount = 0;
  let synced = 0;
  const executor = forceFakeExecutor(() => {
    synced += 1;
    return Promise.resolve({ kind: "noop" as const });
  });
  const { service } = makeForceService({ store, executor });

  const result = await service.forceSyncOversized(SESSION, FILE_KEY);

  assert.deepEqual(result, { kind: "notFound" });
  assert.equal(synced, 0);
});

test("FEA-3489: forceSyncOversized reports permanent for a dead row the cap-bypass can't fix", async () => {
  const store = forceFakeStore();
  store.reviveCount = 0;
  store.fingerprints.set(
    `${SESSION}:${FILE_KEY}`,
    fingerprint({
      status: "dead",
      lastError: "skipped: local transcript source gone after 3 attempt(s)",
    })
  );
  let synced = 0;
  const executor = forceFakeExecutor(() => {
    synced += 1;
    return Promise.resolve({ kind: "noop" as const });
  });
  const { service } = makeForceService({ store, executor });

  const result = await service.forceSyncOversized(SESSION, FILE_KEY);

  assert.deepEqual(result, {
    kind: "permanent",
    reason: "skipped: local transcript source gone after 3 attempt(s)",
  });
  assert.equal(synced, 0);
});

test("FEA-3489: a terminal skip (source gone) during the forced upload is permanent, not retryable", async () => {
  const store = forceFakeStore();
  store.reviveCount = 1;
  store.fingerprints.set(
    `${SESSION}:${FILE_KEY}`,
    fingerprint({
      status: "queued",
      lastError: `${TRANSCRIPT_OVERSIZED_DEAD_LETTER_PREFIX}: 3 bytes exceeds cap`,
    })
  );
  const executor = forceFakeExecutor(() =>
    Promise.resolve({
      kind: "skipped" as const,
      reason: "source gone",
      permanent: true,
    })
  );
  const { service } = makeForceService({ store, executor });

  const result = await service.forceSyncOversized(SESSION, FILE_KEY);

  assert.deepEqual(result, { kind: "permanent", reason: "source gone" });
  assert.equal(store.failures.length, 0);
});

test("FEA-3489: a transient skip (no complete line yet) during the forced upload is retryable failed", async () => {
  const store = forceFakeStore();
  store.reviveCount = 1;
  store.fingerprints.set(
    `${SESSION}:${FILE_KEY}`,
    fingerprint({ status: "queued" })
  );
  const executor = forceFakeExecutor(() =>
    Promise.resolve({ kind: "skipped" as const, reason: "no complete line" })
  );
  const { service } = makeForceService({ store, executor });

  const result = await service.forceSyncOversized(SESSION, FILE_KEY);

  assert.deepEqual(result, { kind: "failed", reason: "no complete line" });
});

test("ISS-4621: a mid-force revocation re-queues without advancing the failure ladder", async () => {
  const store = forceFakeStore();
  store.reviveCount = 1;
  store.fingerprints.set(
    `${SESSION}:${FILE_KEY}`,
    fingerprint({ status: "queued", retryCount: 3 })
  );
  const executor = forceFakeExecutor(() => {
    throw new TranscriptSyncRevokedError();
  });
  const { service } = makeForceService({ store, executor });

  const result = await service.forceSyncOversized(SESSION, FILE_KEY);

  assert.deepEqual(result, { kind: "failed", reason: "sync revoked" });
  assert.equal(store.failures.length, 0, "no ladder advance on a revocation");
  assert.deepEqual(store.revokedRequeues, [`${SESSION}:${FILE_KEY}`]);
});

test("FEA-3489: forceSyncOversized is unavailable when the lane is disabled (never revives)", async () => {
  const store = forceFakeStore();
  store.reviveCount = 1;
  const { service } = makeForceService({ store, enabled: false });

  const result = await service.forceSyncOversized(SESSION, FILE_KEY);

  assert.deepEqual(result, { kind: "unavailable" });
  assert.equal(store.revived.length, 0);
});

test("FEA-3489: the inFlight key is claimed BEFORE the revive so a concurrent pass can't race", async () => {
  const store = forceFakeStore();
  store.reviveCount = 1;
  store.fingerprints.set(
    `${SESSION}:${FILE_KEY}`,
    fingerprint({ status: "queued" })
  );
  let releaseFirst: () => void = () => undefined;
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  let firstStarted: () => void = () => undefined;
  const firstStartedPromise = new Promise<void>((resolve) => {
    firstStarted = resolve;
  });
  const executor = forceFakeExecutor(async () => {
    firstStarted();
    await firstGate;
    return { kind: "uploaded" as const, caughtUp: true };
  });
  const { service } = makeForceService({ store, executor });

  const first = service.forceSyncOversized(SESSION, FILE_KEY);
  await firstStartedPromise;
  const second = await service.forceSyncOversized(SESSION, FILE_KEY);

  assert.deepEqual(second, { kind: "unavailable" });
  assert.equal(store.revived.length, 1);
  releaseFirst();
  assert.deepEqual(await first, { kind: "uploaded", caughtUp: true });
});

test("FEA-3489: a forced upload failure is retryable and records a backoff (not re-dead-lettered under threshold)", async () => {
  const store = forceFakeStore();
  store.reviveCount = 1;
  store.fingerprints.set(
    `${SESSION}:${FILE_KEY}`,
    fingerprint({ status: "queued", retryCount: 1 })
  );
  const executor = forceFakeExecutor(
    failAfterTranscriptPlan(new Error("network reset"))
  );
  const { service } = makeForceService({ store, executor });

  const result = await service.forceSyncOversized(SESSION, FILE_KEY);

  assert.deepEqual(result, { kind: "failed", reason: "network reset" });
  assert.equal(store.failures.length, 1);
  assert.equal(store.failures[0].retryCount, 2);
  assert.equal(store.failures[0].dead, false);
  assert.ok(store.failures[0].nextAttemptAt !== null);
});

test("ISS-8608: a forced sync classifies an expired presign like the drain does — no budget spent", async () => {
  const store = forceFakeStore();
  store.reviveCount = 1;
  store.fingerprints.set(
    `${SESSION}:${FILE_KEY}`,
    fingerprint({ status: "queued", retryCount: 1 })
  );
  const executor = forceFakeExecutor(() => {
    throw new TranscriptSyncClientError(
      "transcript fullPut returned HTTP 403",
      403,
      undefined,
      undefined,
      { errorCode: "ExpiredToken" }
    );
  });
  const { service } = makeForceService({ store, executor });

  const result = await service.forceSyncOversized(SESSION, FILE_KEY);

  assert.equal(result.kind, "failed");
  assert.equal(store.failures.length, 1);
  assert.equal(
    store.failures[0].retryCount,
    1,
    "the counter is FROZEN at its prior value — the sibling case above climbs to 2 on a row-attributable failure, which is what makes this an assertion about the class and not about forcing"
  );
  assert.equal(
    store.failures[0].laneStalledSince,
    NOW,
    "and the wall clock opens, so the terminal path stays reachable"
  );
  assert.equal(store.failures[0].dead, false);
});
