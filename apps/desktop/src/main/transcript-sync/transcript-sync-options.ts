import type { TranscriptEgressGate } from "../../shared/transcript-sync-status-contract.js";
import type { SyncLaneBatchEmit } from "../agent-sync/sync-lane-cloud-health.js";
import type { TranscriptSyncStore } from "../database/transcript-sync-store.js";
import type { MaterializeImportHealthEvent } from "../telemetry/app-otel-runtime-import-health.js";
import type { SignedInUserIdentity } from "../util/user-identity.js";
import type { TranscriptSyncExecutor } from "./transcript-sync-executor.js";
import type {
  TranscriptAccountHold,
  TranscriptFileRef,
  TranscriptFileStat,
  TranscriptSourceHarness,
} from "./transcript-sync-types.js";

export type TimerHandle = ReturnType<typeof setTimeout>;

export type Scheduler = {
  setInterval: (fn: () => void, ms: number) => TimerHandle;
  clearInterval: (handle: TimerHandle) => void;
  setTimeout: (fn: () => void, ms: number) => TimerHandle;
  clearTimeout: (handle: TimerHandle) => void;
};

export const defaultScheduler: Scheduler = {
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (handle) => clearInterval(handle),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle),
};

export type {
  TranscriptSyncStatusCounts,
  TranscriptSyncStatusSnapshot,
} from "../../shared/transcript-sync-status-contract.js";

export type TranscriptHookPayload = {
  hookType: string;
  sessionId?: string;
  transcriptPath?: string;
};

export type TranscriptSyncServiceOptions = {
  getStore: () => TranscriptSyncStore | null;
  buildExecutor: (store: TranscriptSyncStore) => TranscriptSyncExecutor;
  discover: () => TranscriptFileRef[] | Promise<TranscriptFileRef[]>;
  resolveLiveRef?: (
    harness: TranscriptSourceHarness,
    mappedSourcePath: string,
    changedPath: string
  ) => Promise<string | null>;
  listSubagentRefs?: (
    mainTranscriptPath: string
  ) => Promise<Array<{ fileKey: string; sourcePath: string }>>;
  materialize?: () => void | Promise<void>;
  stopMaterialize?: () => void;
  noteMaterializeOutcome?: (kind: MaterializeImportHealthEvent) => void;
  redriveOnStart?: () => Promise<number>;
  isEnabled: () => boolean;
  isOnline: () => boolean;
  getCloudSyncTierGate?: () => TranscriptEgressGate;
  getComputeTargetId?: () => string | null;
  getSyncIdentity?: () => SignedInUserIdentity | null;
  getAccountHold?: () => TranscriptAccountHold | null;
  resolveTrustedTranscriptPath: (path: string) => string | null;
  isPendingTrustedTranscriptPath?: (path: string) => boolean;
  statFile: (path: string) => Promise<TranscriptFileStat | null>;
  now?: () => string;
  sourcePathHash?: (path: string) => string;
  log?: (message: string) => void;
  concurrency?: number;
  scheduler?: Scheduler;
  emitSyncBatch?: SyncLaneBatchEmit;
};
