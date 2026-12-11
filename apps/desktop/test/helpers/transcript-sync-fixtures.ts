import { TranscriptUploadStatus } from "@repo/api/src/types/desktop-transcripts";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import type { SyncLaneBatchEmit } from "../../src/main/agent-sync/sync-lane-cloud-health.js";
import type {
  TranscriptFailureInput,
  TranscriptSettle,
} from "../../src/main/database/transcript-sync-settle.js";
import type {
  TranscriptObserveInput,
  TranscriptSyncStore,
} from "../../src/main/database/transcript-sync-store.js";
import type { TranscriptSyncExecutor } from "../../src/main/transcript-sync/transcript-sync-executor.js";
import type { TranscriptSyncServiceOptions } from "../../src/main/transcript-sync/transcript-sync-options.js";
import { TranscriptSyncService } from "../../src/main/transcript-sync/transcript-sync-service.js";
import type {
  TranscriptFileRef,
  TranscriptFingerprint,
  TranscriptSourceHarness,
} from "../../src/main/transcript-sync/transcript-sync-types.js";
import {
  emptyTranscriptStatusCounts,
  TranscriptEgressGate,
  type TranscriptSyncStatusCounts,
} from "../../src/shared/transcript-sync-status-contract.js";

export const NOW = "2026-07-09T00:00:00.000Z";

export function fingerprint(
  overrides: Partial<TranscriptFingerprint> = {}
): TranscriptFingerprint {
  return {
    externalSessionId: "sess",
    fileKey: "main",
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

export type FakeStore = TranscriptSyncStore & {
  ready: TranscriptFingerprint[];
  recent: TranscriptFingerprint[];
  recentLimits: number[];
  observed: TranscriptObserveInput[];
  failures: TranscriptFailureInput[];
  idleCalls: number;
  cloudUploadedSettles: string[];
  cloudUploadedTargets: (string | null)[];
  requeueCalls: number;
  requeueLeaseMs: number[];
  requeueClaimableFrom: string[];
  strandedRequeueCalls: number;
  strandedRequeueResult: number;
  strandedRequeueTargets: (string | null)[];
  revokedRequeues: string[];
  unsettledRequeues: string[][];
  settledBatches: TranscriptSettle[][];
  rows: Map<string, TranscriptFingerprint>;
  counts: TranscriptSyncStatusCounts;
  statusCountsCalls: number;
};

export function fakeStore(
  ready: TranscriptFingerprint[] = [],
  onObserve?: (input: TranscriptObserveInput) => void
): FakeStore {
  const store = {
    ready,
    recent: [] as TranscriptFingerprint[],
    recentLimits: [] as number[],
    observed: [] as TranscriptObserveInput[],
    failures: [] as TranscriptFailureInput[],
    idleCalls: 0,
    cloudUploadedSettles: [] as string[],
    cloudUploadedTargets: [] as (string | null)[],
    requeueCalls: 0,
    requeueLeaseMs: [] as number[],
    requeueClaimableFrom: [] as string[],
    strandedRequeueCalls: 0,
    strandedRequeueResult: 0,
    strandedRequeueTargets: [] as (string | null)[],
    revokedRequeues: [] as string[],
    unsettledRequeues: [] as string[][],
    settledBatches: [] as TranscriptSettle[][],
    rows: new Map<string, TranscriptFingerprint>(),
    counts: emptyTranscriptStatusCounts(),
    statusCountsCalls: 0,
    get: (externalSessionId: string, fileKey: string) =>
      Promise.resolve(
        store.rows.get(`${externalSessionId}/${fileKey}`) ?? null
      ),
    listRecent: (limit: number) => {
      store.recentLimits.push(limit);
      return Promise.resolve(store.recent);
    },
    statusCounts: () => {
      store.statusCountsCalls += 1;
      return Promise.resolve(store.counts);
    },
    listReady: () => Promise.resolve(store.ready),
    observe: (input: TranscriptObserveInput) => {
      store.observed.push(input);
      onObserve?.(input);
      return Promise.resolve(fingerprint(input));
    },
    markUploading: () => Promise.resolve(true),
    markIdle: () => {
      store.idleCalls += 1;
      return Promise.resolve();
    },
    markCloudUploaded: (
      externalSessionId: string,
      fileKey: string,
      _now: string,
      computeTargetId: string | null
    ) => {
      store.cloudUploadedSettles.push(`${externalSessionId}:${fileKey}`);
      store.cloudUploadedTargets.push(computeTargetId);
      return Promise.resolve();
    },
    markDead: () => Promise.resolve(),
    recordUploaded: () => Promise.resolve(),
    recordFailure: (input: TranscriptFailureInput) => {
      store.failures.push(input);
      return Promise.resolve();
    },
    requeueExpiredUploadLeases: (input: {
      now: string;
      leaseMs: number;
      claimableFrom: string;
    }) => {
      store.requeueCalls += 1;
      store.requeueLeaseMs.push(input.leaseMs);
      store.requeueClaimableFrom.push(input.claimableFrom);
      return Promise.resolve(0);
    },
    requeueStrandedMissingBlobs: (input: {
      now: string;
      computeTargetId: string | null;
    }) => {
      store.strandedRequeueCalls += 1;
      store.strandedRequeueTargets.push(input.computeTargetId);
      return Promise.resolve(store.strandedRequeueResult);
    },
    requeueRevoked: (externalSessionId: string, fileKey: string) => {
      store.revokedRequeues.push(`${externalSessionId}:${fileKey}`);
      return Promise.resolve(1);
    },
    recordBatchSettled: (settles: TranscriptSettle[]) => {
      if (settles.length === 0) {
        return Promise.resolve();
      }
      store.settledBatches.push(settles);
      for (const settle of settles) {
        if (settle.kind === "idle") {
          store.idleCalls += 1;
        } else if (settle.kind === "cloudUploaded") {
          store.cloudUploadedSettles.push(
            `${settle.externalSessionId}:${settle.fileKey}`
          );
        } else if (settle.kind === "failure") {
          store.failures.push(settle);
        }
      }
      return Promise.resolve();
    },
    loadLaneGiveUp: () => Promise.resolve(null),
    recordLaneGiveUp: () => Promise.resolve(),
    reviveEnvironmentUnavailableDeadLetters: () => Promise.resolve(0),
    requeueUnsettledBatch: (
      identities: readonly { externalSessionId: string; fileKey: string }[]
    ) => {
      if (identities.length === 0) {
        return Promise.resolve(0);
      }
      store.unsettledRequeues.push(
        identities.map(
          (identity) => `${identity.externalSessionId}:${identity.fileKey}`
        )
      );
      return Promise.resolve(identities.length);
    },
  };
  return store as unknown as FakeStore;
}

export type TimerHandle = ReturnType<typeof setTimeout>;
export type FakeSchedulerImpl = {
  setInterval: (fn: () => void, ms: number) => TimerHandle;
  clearInterval: (h: TimerHandle) => void;
  setTimeout: (fn: () => void, ms: number) => TimerHandle;
  clearTimeout: (h: TimerHandle) => void;
};
export type FakeScheduler = {
  scheduler: FakeSchedulerImpl;
  timeouts: Array<() => void>;
};

const asHandle = (n: number): TimerHandle => n as unknown as TimerHandle;

export function fakeScheduler(): FakeScheduler {
  const timeouts: Array<() => void> = [];
  return {
    timeouts,
    scheduler: {
      setInterval: () => asHandle(0),
      clearInterval: () => undefined,
      setTimeout: (fn) => {
        timeouts.push(fn);
        return asHandle(timeouts.length);
      },
      clearTimeout: () => undefined,
    },
  };
}

export const flush = () => new Promise((resolve) => setImmediate(resolve));

export type ServiceOverrides = {
  store?: FakeStore | null;
  executor?: TranscriptSyncExecutor;
  enabled?: boolean;
  online?: boolean;
  tierAllowed?: boolean;
  discover?: () => TranscriptFileRef[];
  scheduler?: FakeScheduler["scheduler"];
  getComputeTargetId?: () => string | null;
  getAccountHold?: TranscriptSyncServiceOptions["getAccountHold"];
  trustPath?: (path: string) => string | null;
  tierAllowedFn?: () => boolean;
  tierGateFn?: () => TranscriptEgressGate;
  isPendingPath?: (path: string) => boolean;
  log?: (message: string) => void;
  concurrency?: number;
  emitSyncBatch?: SyncLaneBatchEmit;
  now?: () => string;
  materialize?: () => void | Promise<void>;
  redriveOnStart?: () => Promise<number>;
  resolveLiveRef?: (
    harness: TranscriptSourceHarness,
    mappedSourcePath: string,
    changedPath: string
  ) => Promise<string | null>;
  listSubagentRefs?: (
    mainTranscriptPath: string
  ) => Promise<Array<{ fileKey: string; sourcePath: string }>>;
  statFile?: (
    path: string
  ) => Promise<{ size: number; mtimeMs: number } | null>;
};

export function deferred<T = void>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function resolveTierGate(
  overrides: ServiceOverrides
): (() => TranscriptEgressGate) | undefined {
  if (overrides.tierGateFn) {
    return overrides.tierGateFn;
  }
  if (overrides.tierAllowedFn) {
    const allowedFn = overrides.tierAllowedFn;
    return () => booleanToGate(allowedFn());
  }
  if (overrides.tierAllowed === undefined) {
    return undefined;
  }
  return () => booleanToGate(overrides.tierAllowed as boolean);
}

function booleanToGate(allowed: boolean): TranscriptEgressGate {
  return allowed ? TranscriptEgressGate.Allowed : TranscriptEgressGate.Denied;
}

export type FakeExecutor = TranscriptSyncExecutor & {
  skipNotifications: {
    key: string;
    reason: string;
    computeTargetId: string | null;
  }[];
};

export function fakeExecutor(
  overrides: {
    syncFile?: TranscriptSyncExecutor["syncFile"];
    skipAck?: boolean;
    skipStatus?: TranscriptUploadStatus;
    skipReason?: TranscriptSkipReason;
  } = {}
): FakeExecutor {
  const executor = {
    skipNotifications: [] as {
      key: string;
      reason: string;
      computeTargetId: string | null;
    }[],
    syncFile:
      overrides.syncFile ?? (() => Promise.resolve({ kind: "noop" as const })),
    notifyPermanentSkip: (
      fp: TranscriptFingerprint,
      reason: string,
      computeTargetId?: string | null
    ) => {
      executor.skipNotifications.push({
        key: `${fp.externalSessionId}:${fp.fileKey}`,
        reason,
        computeTargetId: computeTargetId ?? null,
      });
      if ((overrides.skipAck ?? true) === false) {
        return Promise.resolve({ acked: false as const });
      }
      return Promise.resolve({
        acked: true as const,
        status: overrides.skipStatus ?? TranscriptUploadStatus.Skipped,
        reason: overrides.skipReason ?? TranscriptSkipReason.TooLarge,
      });
    },
  };
  return executor as unknown as FakeExecutor;
}

export function makeService(overrides: ServiceOverrides = {}) {
  const store = overrides.store === undefined ? fakeStore() : overrides.store;
  const executor = overrides.executor ?? fakeExecutor();
  const service = new TranscriptSyncService({
    getStore: () => store,
    buildExecutor: () => executor,
    discover: overrides.discover ?? (() => []),
    materialize: overrides.materialize,
    redriveOnStart: overrides.redriveOnStart,
    isEnabled: () => overrides.enabled ?? true,
    isOnline: () => overrides.online ?? true,
    getCloudSyncTierGate: resolveTierGate(overrides),
    getComputeTargetId: overrides.getComputeTargetId,
    getAccountHold: overrides.getAccountHold,
    resolveTrustedTranscriptPath: overrides.trustPath ?? ((path) => path),
    resolveLiveRef: overrides.resolveLiveRef,
    listSubagentRefs: overrides.listSubagentRefs,
    isPendingTrustedTranscriptPath: overrides.isPendingPath,
    statFile:
      overrides.statFile ?? (() => Promise.resolve({ size: 10, mtimeMs: 1 })),
    now: overrides.now ?? (() => NOW),
    log: overrides.log,
    scheduler: overrides.scheduler,
    concurrency: overrides.concurrency ?? 2,
    emitSyncBatch: overrides.emitSyncBatch,
  });
  return { service, store };
}

export function failAfterTranscriptPlan(
  error: Error
): TranscriptSyncExecutor["syncFile"] {
  return (_fingerprint, options) => {
    options?.onPlanAnswered?.();
    return Promise.reject(error);
  };
}
