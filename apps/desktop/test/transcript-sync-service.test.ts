import assert from "node:assert/strict";
import { TranscriptUploadStatus } from "@repo/api/src/types/desktop-transcripts";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { test } from "vitest";
import {
  type TranscriptSyncExecutor,
  TranscriptSyncRevokedError,
} from "../src/main/transcript-sync/transcript-sync-executor.js";
import {
  TRANSCRIPT_UPLOAD_LEASE_MS,
  type TranscriptFileRef,
  type TranscriptFingerprint,
} from "../src/main/transcript-sync/transcript-sync-types.js";
import {
  emptyTranscriptStatusCounts,
  TranscriptEgressGate,
} from "../src/shared/transcript-sync-status-contract.js";
import {
  failAfterTranscriptPlan,
  fakeExecutor,
  fakeScheduler,
  fakeStore,
  fingerprint,
  flush,
  makeService,
} from "./helpers/transcript-sync-fixtures.js";

type Deferred = { promise: Promise<void>; resolve: () => void };
function deferred(): Deferred {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

test("drainOnce processes ready files up to the concurrency cap", async () => {
  const calls: string[] = [];
  const executor = {
    syncFile: (fp: TranscriptFingerprint) => {
      calls.push(fp.externalSessionId);
      return Promise.resolve({ kind: "noop" as const });
    },
  } as TranscriptSyncExecutor;
  const store = fakeStore([
    fingerprint({ externalSessionId: "a" }),
    fingerprint({ externalSessionId: "b" }),
    fingerprint({ externalSessionId: "c" }),
  ]);
  const { service } = makeService({ store, executor });

  await service.drainOnce();
  assert.equal(calls.length, 2);
});

test("a failed sync records a backoff retry", async () => {
  const executor = fakeExecutor({
    syncFile: failAfterTranscriptPlan(new Error("upload failed")),
  });
  const store = fakeStore([fingerprint({ retryCount: 0 })]);
  const { service } = makeService({ store, executor });

  await service.drainOnce();
  assert.equal(store.failures.length, 1);
  assert.equal(store.failures[0].retryCount, 1);
  assert.equal(store.failures[0].dead, false);
  assert.equal(store.failures[0].nextAttemptAt, "2026-07-09T00:00:30.000Z");
});

test("the fifth consecutive failure dead-letters the file once the cloud acknowledged the skip", async () => {
  const executor = fakeExecutor({
    syncFile: failAfterTranscriptPlan(new Error("still failing")),
    skipAck: true,
  });
  const store = fakeStore([fingerprint({ retryCount: 4 })]);
  const { service } = makeService({ store, executor });

  await service.drainOnce();
  assert.equal(store.failures[0].retryCount, 5);
  assert.equal(store.failures[0].dead, true);
  assert.equal(store.failures[0].nextAttemptAt, null);
  assert.deepEqual(executor.skipNotifications, [
    {
      key: "sess:main",
      reason: TranscriptSkipReason.RetriesExhausted,
      computeTargetId: null,
    },
  ]);
});

test("the terminal skip is pinned to the target the failed attempt ran against (ISS-4621)", async () => {
  const executor = fakeExecutor({
    syncFile: failAfterTranscriptPlan(new Error("still failing")),
  });
  const store = fakeStore([fingerprint({ retryCount: 4 })]);
  const { service } = makeService({
    store,
    executor,
    getComputeTargetId: () => "ct-attempt",
  });

  await service.drainOnce();
  assert.equal(executor.skipNotifications[0]?.computeTargetId, "ct-attempt");
});

test("the fifth consecutive failure stays retryable when the cloud skip is NOT acknowledged (ISS-4621)", async () => {
  const executor = fakeExecutor({
    syncFile: failAfterTranscriptPlan(new Error("still failing")),
    skipAck: false,
  });
  const store = fakeStore([fingerprint({ retryCount: 4 })]);
  const { service } = makeService({ store, executor });

  await service.drainOnce();
  assert.equal(store.failures[0].retryCount, 5);
  assert.equal(store.failures[0].dead, false);
  assert.equal(store.failures[0].nextAttemptAt, "2026-07-09T00:08:00.000Z");
  assert.equal(executor.skipNotifications.length, 1);
});

test("ISS-4695: the fifth consecutive failure settles the row READABLE (not failed) when the cloud already holds the upload (status uploaded)", async () => {
  const executor = fakeExecutor({
    syncFile: failAfterTranscriptPlan(new Error("still failing")),
    skipAck: true,
    skipStatus: TranscriptUploadStatus.Uploaded,
  });
  const store = fakeStore([fingerprint({ retryCount: 4 })]);
  const { service } = makeService({ store, executor });

  await service.drainOnce();
  assert.equal(store.failures.length, 0);
  assert.deepEqual(store.cloudUploadedSettles, ["sess:main"]);
  assert.equal(store.idleCalls, 0);
  assert.equal(executor.skipNotifications.length, 1);
});

test("an under-threshold failure never emits a terminal skip notification", async () => {
  const executor = fakeExecutor({
    syncFile: () => {
      throw new Error("first failure");
    },
  });
  const store = fakeStore([fingerprint({ retryCount: 0 })]);
  const { service } = makeService({ store, executor });

  await service.drainOnce();
  assert.equal(store.failures[0].dead, false);
  assert.equal(executor.skipNotifications.length, 0);
});

test("a mid-upload revocation re-queues the row without dead-lettering or a retry (ISS-4621)", async () => {
  const executor = fakeExecutor({
    syncFile: () => {
      throw new TranscriptSyncRevokedError();
    },
  });
  const store = fakeStore([fingerprint({ retryCount: 3 })]);
  const { service } = makeService({ store, executor });

  await service.drainOnce();
  assert.equal(store.failures.length, 0, "no backoff failure on a revocation");
  assert.equal(store.idleCalls, 0, "never settles to the absorbing idle state");
  assert.deepEqual(store.revokedRequeues, ["sess:main"]);
});

test("drainOnce never touches the executor unless the lane may run", async () => {
  const calls: string[] = [];
  const executor = {
    syncFile: (fp: TranscriptFingerprint) => {
      calls.push(fp.externalSessionId);
      return Promise.resolve({ kind: "noop" as const });
    },
  } as TranscriptSyncExecutor;

  const flagOff = makeService({
    store: fakeStore([fingerprint()]),
    executor,
    enabled: false,
  });
  await flagOff.service.drainOnce();

  const offline = makeService({
    store: fakeStore([fingerprint()]),
    executor,
    online: false,
  });
  await offline.service.drainOnce();

  assert.equal(calls.length, 0);
});

test("the transcript lane is suppressed when the consent tier disallows it", async () => {
  const calls: string[] = [];
  const executor = {
    syncFile: (fp: TranscriptFingerprint) => {
      calls.push(fp.externalSessionId);
      return Promise.resolve({ kind: "noop" as const });
    },
  } as TranscriptSyncExecutor;
  const { service } = makeService({
    store: fakeStore([fingerprint()]),
    executor,
    enabled: true,
    online: true,
    tierAllowed: false,
  });

  await service.drainOnce();
  assert.equal(
    calls.length,
    0,
    "no transcript contents may leave the machine when the tier disallows it"
  );
});

test("the transcript lane runs when the consent tier allows it", async () => {
  const calls: string[] = [];
  const executor = {
    syncFile: (fp: TranscriptFingerprint) => {
      calls.push(fp.externalSessionId);
      return Promise.resolve({ kind: "noop" as const });
    },
  } as TranscriptSyncExecutor;
  const { service } = makeService({
    store: fakeStore([fingerprint({ externalSessionId: "allowed" })]),
    executor,
    enabled: true,
    online: true,
    tierAllowed: true,
  });

  await service.drainOnce();
  assert.deepEqual(calls, ["allowed"]);
});

test("ISS-4647: stranded missing-blob recovery runs on EVERY sweep, not once per boot", async () => {
  const store = fakeStore();
  store.strandedRequeueResult = 3;
  const { service } = makeService({ store });

  await service.sweepOnce();
  await service.sweepOnce();
  await service.sweepOnce();
  assert.equal(store.strandedRequeueCalls, 3);
});

test("ISS-4647: the stranded re-arm is scoped to the CURRENT compute target", async () => {
  const store = fakeStore();
  const { service } = makeService({
    store,
    getComputeTargetId: () => "ct-current",
  });

  await service.sweepOnce();

  assert.deepEqual(store.strandedRequeueTargets, ["ct-current"]);
});

test("ISS-4647: a rejected stranded re-arm does NOT abort the sweep and retries next sweep", async () => {
  const store = fakeStore();
  const logs: string[] = [];
  let calls = 0;
  store.requeueStrandedMissingBlobs = () => {
    calls += 1;
    return calls === 1
      ? Promise.reject(new Error("db-host busy"))
      : Promise.resolve(2);
  };
  const { service } = makeService({
    store,
    log: (message) => logs.push(message),
    discover: () => [
      {
        externalSessionId: "sess-1",
        fileKey: "main",
        sourceHarness: "claude",
        sourcePath: "/p/sess-1.jsonl",
      },
    ],
  });

  await service.sweepOnce();

  assert.equal(store.observed.length, 1, "discovery still ran");
  assert.ok(logs.some((line) => line.includes("db-host busy")));

  await service.sweepOnce();
  assert.equal(calls, 2);
});

test("ISS-4647: a rejected upload-lease reclaim does NOT abort the sweep and retries next sweep", async () => {
  const store = fakeStore();
  const logs: string[] = [];
  let calls = 0;
  store.requeueExpiredUploadLeases = () => {
    calls += 1;
    return calls === 1
      ? Promise.reject(new Error("db-host busy"))
      : Promise.resolve(1);
  };
  const { service } = makeService({
    store,
    log: (message) => logs.push(message),
  });

  await service.sweepOnce();
  assert.ok(logs.some((line) => line.includes("db-host busy")));

  await service.sweepOnce();
  assert.equal(calls, 2);
});

test("ISS-7097: the upload-lease reclaim runs on EVERY sweep, not once per process", async () => {
  const store = fakeStore();
  const { service } = makeService({ store });

  await service.sweepOnce();
  await service.sweepOnce();
  await service.sweepOnce();

  assert.equal(
    store.requeueCalls,
    3,
    "a latched reclaim would stop at 1 and strand every settle lost after the first sweep"
  );
  assert.deepEqual(
    store.requeueLeaseMs,
    [
      TRANSCRIPT_UPLOAD_LEASE_MS,
      TRANSCRIPT_UPLOAD_LEASE_MS,
      TRANSCRIPT_UPLOAD_LEASE_MS,
    ],
    "the sweep must pass the real lease bound, not a local literal"
  );
});

test("stranded missing-blob recovery runs even while the consent tier is closed (ISS-4621)", async () => {
  const store = fakeStore();
  const { service } = makeService({ store, tierAllowed: false });

  await service.sweepOnce();

  assert.equal(store.strandedRequeueCalls, 1);
});

test("observe carries the current compute target so a target switch re-queues", async () => {
  const store = fakeStore();
  const { service } = makeService({
    store,
    getComputeTargetId: () => "ct-current",
  });

  service.enqueueClaudeHook({
    hookType: "Stop",
    sessionId: "sess-9",
    transcriptPath: "/p/sess-9.jsonl",
  });
  await flush();

  assert.equal(store.observed[0].currentComputeTargetId, "ct-current");
});

test("an overlapping drainOnce refills a free slot mid-batch (FEA-3388)", async () => {
  const gates = new Map<string, Deferred>();
  const started: string[] = [];
  const executor = {
    syncFile: (fp: TranscriptFingerprint) => {
      started.push(fp.externalSessionId);
      const gate = deferred();
      gates.set(fp.externalSessionId, gate);
      return gate.promise.then(() => ({ kind: "noop" as const }));
    },
  } as TranscriptSyncExecutor;
  const store = fakeStore([fingerprint({ externalSessionId: "slow" })]);
  const { service } = makeService({ store, executor });

  const first = service.drainOnce();
  await flush();
  assert.deepEqual(started, ["slow"]);

  store.ready = [
    fingerprint({ externalSessionId: "slow" }),
    fingerprint({ externalSessionId: "live" }),
  ];
  const second = service.drainOnce();
  await flush();
  assert.deepEqual(
    started,
    ["slow", "live"],
    "the second drain filled the free slot while the first was still in flight"
  );

  gates.get("slow")?.resolve();
  gates.get("live")?.resolve();
  await Promise.all([first, second]);
});

test("overlapping drains never exceed the concurrency cap (FEA-3388)", async () => {
  const gates = new Map<string, Deferred>();
  let active = 0;
  let maxActive = 0;
  const executor = {
    syncFile: (fp: TranscriptFingerprint) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      const gate = deferred();
      gates.set(fp.externalSessionId, gate);
      return gate.promise.then(() => {
        active -= 1;
        return { kind: "noop" as const };
      });
    },
  } as TranscriptSyncExecutor;
  const store = fakeStore([
    fingerprint({ externalSessionId: "a" }),
    fingerprint({ externalSessionId: "b" }),
    fingerprint({ externalSessionId: "c" }),
    fingerprint({ externalSessionId: "d" }),
  ]);
  const { service } = makeService({ store, executor });

  const drains = [service.drainOnce(), service.drainOnce()];
  await flush();
  assert.ok(
    maxActive <= 2,
    `concurrency cap breached: ${maxActive} uploads ran at once`
  );

  for (const gate of gates.values()) {
    gate.resolve();
  }
  await Promise.all(drains);
});

test("sweepOnce observes every discovered file as backfill then drains", async () => {
  const store = fakeStore();
  const refs: TranscriptFileRef[] = [
    {
      externalSessionId: "s1",
      fileKey: "main",
      sourceHarness: "claude",
      sourcePath: "/p/s1.jsonl",
    },
    {
      externalSessionId: "s1",
      fileKey: "subagent:x",
      sourceHarness: "claude",
      sourcePath: "/p/s1/subagents/x.jsonl",
    },
  ];
  const { service } = makeService({ store, discover: () => refs });

  await service.sweepOnce();
  assert.equal(store.observed.length, 2);
  assert.ok(store.observed.every((o) => o.syncClass === "backfill"));
});

test("sweepOnce does not enqueue rows the drain can't process when the tier is closed (FEA-3463)", async () => {
  const store = fakeStore();
  const refs: TranscriptFileRef[] = [
    {
      externalSessionId: "s1",
      fileKey: "main",
      sourceHarness: "claude",
      sourcePath: "/p/s1.jsonl",
    },
  ];
  const { service } = makeService({
    store,
    discover: () => refs,
    tierAllowed: false,
  });

  await service.sweepOnce();
  assert.equal(
    store.observed.length,
    0,
    "no queued rows may be written while the consent tier is closed"
  );
});

test("sweepOnce still runs one-shot boot recovery even when the tier is closed", async () => {
  const store = fakeStore();
  const { service } = makeService({ store, tierAllowed: false });

  await service.sweepOnce();
  assert.equal(store.requeueCalls, 1);
  assert.equal(store.observed.length, 0);
});

test("a closed tier logs suppression once, then re-logs after a reopen→reclose", async () => {
  const logs: string[] = [];
  let allowed = false;
  const { service } = makeService({
    tierAllowedFn: () => allowed,
    log: (message) => logs.push(message),
  });

  const suppressed = () =>
    logs.filter((m) => m.includes("suppressed by consent tier")).length;

  await service.sweepOnce();
  await service.sweepOnce();
  assert.equal(suppressed(), 1, "suppression is logged once, not every sweep");

  allowed = true;
  await service.sweepOnce();
  allowed = false;
  await service.sweepOnce();
  assert.equal(suppressed(), 2, "a later re-closure logs again");
});

test("a live hook does not enqueue when the consent tier is closed (FEA-3463)", async () => {
  const store = fakeStore();
  const { service } = makeService({ store, tierAllowed: false });

  service.enqueueClaudeHook({
    hookType: "Stop",
    sessionId: "sess-9",
    transcriptPath: "/p/sess-9.jsonl",
  });
  await flush();

  assert.equal(
    store.observed.length,
    0,
    "no live queued rows while the consent tier is closed"
  );
});

test("a debounce timer armed while the tier was open drops the row if the tier closes before it fires (FEA-3463)", async () => {
  const store = fakeStore();
  const sched = fakeScheduler();
  let allowed = true;
  const { service } = makeService({
    store,
    scheduler: sched.scheduler,
    tierAllowedFn: () => allowed,
  });

  service.enqueueClaudeHook({
    hookType: "PostToolUse",
    sessionId: "sess-9",
    transcriptPath: "/p/sess-9.jsonl",
  });
  assert.equal(sched.timeouts.length, 1);

  allowed = false;
  sched.timeouts[0]();
  await flush();

  assert.equal(
    store.observed.length,
    0,
    "a debounce firing after the tier closes must not enqueue an un-drainable row"
  );
});

test("a failing observe on one file does not prevent later files from being queued (FEA-3475)", async () => {
  const observedPaths: string[] = [];
  const store = fakeStore();
  const originalObserve = store.observe.bind(store);
  store.observe = (input) => {
    if (input.sourcePath === "/bad/path.jsonl") {
      return Promise.reject(new Error("simulated SQLite error"));
    }
    observedPaths.push(input.sourcePath);
    return originalObserve(input);
  };

  const refs: TranscriptFileRef[] = [
    {
      externalSessionId: "s1",
      fileKey: "main",
      sourceHarness: "claude",
      sourcePath: "/good/before.jsonl",
    },
    {
      externalSessionId: "s2",
      fileKey: "main",
      sourceHarness: "claude",
      sourcePath: "/bad/path.jsonl",
    },
    {
      externalSessionId: "s3",
      fileKey: "main",
      sourceHarness: "claude",
      sourcePath: "/good/after.jsonl",
    },
  ];

  const logs: string[] = [];
  const { service } = makeService({
    store,
    discover: () => refs,
    log: (message) => logs.push(message),
    concurrency: 1,
  });

  await service.sweepOnce();

  assert.ok(
    observedPaths.includes("/good/before.jsonl"),
    "file before the bad one must be observed"
  );
  assert.ok(
    observedPaths.includes("/good/after.jsonl"),
    "file after the bad one must not be starved"
  );
  assert.ok(
    logs.some(
      (l) =>
        l.includes("transcript sweep skipped") && l.includes("/bad/path.jsonl")
    ),
    "skipped file must be logged with its path"
  );
});

test("ISS-5348: getStatusSnapshot reports the whole-table status census, not a sampled window", async () => {
  const store = fakeStore();
  store.counts = {
    ...emptyTranscriptStatusCounts(),
    queued: 3,
    failed: 1,
  };
  const { service } = makeService({ store, enabled: true, online: false });

  const snapshot = await service.getStatusSnapshot();

  assert.equal(store.statusCountsCalls, 1);
  assert.deepEqual(store.recentLimits, []);
  assert.equal(snapshot.enabled, true);
  assert.equal(snapshot.online, false);
  assert.deepEqual(snapshot.statusCounts, {
    idle: 0,
    queued: 3,
    uploading: 0,
    failed: 1,
    dead: 0,
  });
});

test("getStatusSnapshot returns a zero census and skips the store read when unavailable", async () => {
  const { service } = makeService({ store: null });

  const snapshot = await service.getStatusSnapshot();

  assert.deepEqual(snapshot.statusCounts, emptyTranscriptStatusCounts());
});

test("FEA-3932: sweepOnce materializes BEFORE discovery so discovery sees fresh files", async () => {
  const order: string[] = [];
  const { service } = makeService({
    materialize: () => {
      order.push("materialize");
    },
    discover: () => {
      order.push("discover");
      return [];
    },
  });
  await service.sweepOnce();
  assert.deepEqual(order, ["materialize", "discover"]);
});

test("FEA-3932: a materialize failure does not abort the discovery sweep", async () => {
  let discovered = false;
  const { service } = makeService({
    materialize: () => {
      throw new Error("db locked");
    },
    discover: () => {
      discovered = true;
      return [];
    },
  });
  await service.sweepOnce();
  assert.equal(discovered, true);
});

test("FEA-3932: materialize is suppressed while the consent tier is closed", async () => {
  let materialized = false;
  const { service } = makeService({
    tierAllowed: false,
    materialize: () => {
      materialized = true;
    },
  });
  await service.sweepOnce();
  assert.equal(materialized, false);
});

test("FEA-3932: redriveOnStart runs exactly once across repeated sweeps", async () => {
  let redriveCalls = 0;
  const { service } = makeService({
    redriveOnStart: () => {
      redriveCalls += 1;
      return Promise.resolve(2);
    },
  });
  await service.sweepOnce();
  await service.sweepOnce();
  assert.equal(redriveCalls, 1);
});

test("FEA-3932: redriveOnStart does NOT fire (or burn its latch) while the consent tier is closed", async () => {
  let redriveCalls = 0;
  let tierOpen = false;
  const { service } = makeService({
    tierAllowedFn: () => tierOpen,
    redriveOnStart: () => {
      redriveCalls += 1;
      return Promise.resolve(2);
    },
  });
  await service.sweepOnce();
  assert.equal(redriveCalls, 0);
  tierOpen = true;
  await service.sweepOnce();
  assert.equal(redriveCalls, 1);
});

test("ISS-4716: getStatusSnapshot exposes the tier and store preconditions shouldRun() gates on", async () => {
  const { service } = makeService({
    enabled: true,
    online: true,
    tierAllowed: false,
  });

  const snapshot = await service.getStatusSnapshot();

  assert.equal(snapshot.enabled, true);
  assert.equal(snapshot.tierGate, TranscriptEgressGate.Denied);
  assert.equal(snapshot.storeReady, true);
});

test("ISS-7516: getStatusSnapshot publishes the lane's own compute-target identity", async () => {
  const { service } = makeService({
    enabled: true,
    getComputeTargetId: () => "compute-target-this",
  });

  const snapshot = await service.getStatusSnapshot();

  assert.equal(snapshot.computeTargetId, "compute-target-this");
});

test("ISS-7516: getStatusSnapshot reports a null identity when the lane has none", async () => {
  const { service } = makeService({ enabled: true });

  const snapshot = await service.getStatusSnapshot();

  assert.equal(snapshot.computeTargetId, null);
});

test("ISS-4716: getStatusSnapshot reports storeReady false when the store is not up", async () => {
  const { service } = makeService({ store: null, enabled: true });

  const snapshot = await service.getStatusSnapshot();

  assert.equal(snapshot.storeReady, false);
  assert.deepEqual(snapshot.statusCounts, emptyTranscriptStatusCounts());
});

test("ISS-4716: an unwired tier gate reports Allowed (the documented fail-open)", async () => {
  const { service } = makeService({ enabled: true, online: true });

  const snapshot = await service.getStatusSnapshot();

  assert.equal(snapshot.tierGate, TranscriptEgressGate.Allowed);
});
