import { createHash } from "node:crypto";
import type { TranscriptForceArchiveResult } from "../../shared/transcript-read-contract.js";
import {
  emptyTranscriptStatusCounts,
  TranscriptEgressGate,
  TranscriptSyncClass,
} from "../../shared/transcript-sync-status-contract.js";
import type { TranscriptSyncStore } from "../database/transcript-sync-store.js";
import {
  BackgroundTaskTracker,
  type QuiesceOutcome,
  type QuiesceTimerDeps,
} from "../lifecycle/sync-lane-quiesce.js";
import { TranscriptDiscoverySweeper } from "./transcript-discovery-sweep.js";
import {
  TranscriptDrainQueue,
  type TranscriptSyncRuntime,
} from "./transcript-drain-queue.js";
import type { TranscriptLiveActivity } from "./transcript-live-activity.js";
import { TranscriptLiveEnqueue } from "./transcript-live-enqueue.js";
import type { TranscriptObserveDeps } from "./transcript-observe.js";
import { observeTranscriptRef } from "./transcript-observe.js";
import { sweepTranscriptRedactionScratch } from "./transcript-redaction-scratch.js";
import {
  defaultScheduler,
  type Scheduler,
  type TimerHandle,
  type TranscriptHookPayload,
  type TranscriptSyncServiceOptions,
  type TranscriptSyncStatusSnapshot,
} from "./transcript-sync-options.js";
import {
  TRANSCRIPT_SYNC_CONCURRENCY,
  TRANSCRIPT_SYNC_SWEEP_INTERVAL_MS,
  TRANSCRIPT_SYNC_TICK_INTERVAL_MS,
  type TranscriptFileRef,
} from "./transcript-sync-types.js";

const DRAIN_GATED_LOG_THROTTLE_MS = 60_000;

export class TranscriptSyncService {
  private started = false;
  private drainTimer: TimerHandle | null = null;
  private sweepTimer: TimerHandle | null = null;
  private cachedStore: TranscriptSyncStore | null = null;
  private cachedExecutor: TranscriptSyncRuntime["executor"] | null = null;
  private lastDrainGatedLogAt = 0;
  private readonly inFlight = new BackgroundTaskTracker();

  private readonly opts: TranscriptSyncServiceOptions;
  private readonly scheduler: Scheduler;
  private readonly concurrency: number;

  private readonly observe: TranscriptObserveDeps;
  private readonly queue: TranscriptDrainQueue;
  private readonly sweeper: TranscriptDiscoverySweeper;
  private readonly live: TranscriptLiveEnqueue;

  constructor(options: TranscriptSyncServiceOptions) {
    this.opts = options;
    this.scheduler = options.scheduler ?? defaultScheduler;
    this.concurrency = options.concurrency ?? TRANSCRIPT_SYNC_CONCURRENCY;
    this.observe = {
      statFile: (filePath) => this.opts.statFile(filePath),
      hashPath: (filePath) => this.hashPath(filePath),
      getComputeTargetId: () => this.opts.getComputeTargetId?.() ?? null,
      getSyncIdentity: () => this.opts.getSyncIdentity?.() ?? null,
      getAccountHold: () => this.opts.getAccountHold?.() ?? null,
      now: () => this.now(),
    };
    this.queue = new TranscriptDrainQueue({
      shouldRun: () => this.shouldRun(),
      resolveRuntime: () => this.resolveRuntime(),
      getComputeTargetId: () => this.opts.getComputeTargetId?.() ?? null,
      getAccountHold: () => this.opts.getAccountHold?.() ?? null,
      statFile: (filePath) => this.opts.statFile(filePath),
      now: () => this.now(),
      log: (message) => this.log(message),
      concurrency: this.concurrency,
      emitSyncBatch: (event) => this.opts.emitSyncBatch?.(event),
    });
    this.sweeper = new TranscriptDiscoverySweeper({
      opts: this.opts,
      observe: this.observe,
      tierAllowsSync: () => this.tierAllowsSync(),
      now: () => this.now(),
      log: (message) => this.log(message),
      concurrency: this.concurrency,
      drainOnce: () => this.drainOnce(),
    });
    this.live = new TranscriptLiveEnqueue({
      opts: this.opts,
      scheduler: this.scheduler,
      observe: this.observe,
      tierAllowsSync: () => this.tierAllowsSync(),
      log: (message) => this.log(message),
      runDetached: (work) => this.runDetached(work),
      enqueueAndDrain: (ref) => this.enqueueAndDrain(ref),
      drainOnce: () => this.drainOnce(),
    });
  }

  private now(): string {
    return this.opts.now ? this.opts.now() : new Date().toISOString();
  }

  private hashPath(path: string): string {
    return this.opts.sourcePathHash
      ? this.opts.sourcePathHash(path)
      : createHash("sha256").update(path).digest("hex");
  }

  private log(message: string): void {
    this.opts.log?.(message);
  }

  private runDetached(work: Promise<unknown>): void {
    this.inFlight.track(
      work.catch((error) =>
        this.log(
          `transcript task error: ${error instanceof Error ? error.message : String(error)}`
        )
      )
    );
  }

  private tierGate(): TranscriptEgressGate {
    return this.opts.getCloudSyncTierGate?.() ?? TranscriptEgressGate.Allowed;
  }

  private tierAllowsSync(): boolean {
    return this.tierGate() === TranscriptEgressGate.Allowed;
  }

  isRunning(): boolean {
    return this.started && this.shouldRun();
  }

  private shouldRun(): boolean {
    return (
      this.tierAllowsSync() &&
      this.opts.isEnabled() &&
      this.opts.isOnline() &&
      Boolean(this.opts.getStore())
    );
  }

  private resolveRuntime(): TranscriptSyncRuntime | null {
    const store = this.opts.getStore();
    if (!store) {
      this.cachedStore = null;
      this.cachedExecutor = null;
      return null;
    }
    if (store !== this.cachedStore || !this.cachedExecutor) {
      this.cachedStore = store;
      this.cachedExecutor = this.opts.buildExecutor(store);
    }
    return { store, executor: this.cachedExecutor };
  }

  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    this.runDetached(sweepTranscriptRedactionScratch());
    if (!this.opts.isEnabled()) {
      return;
    }
    this.drainTimer = this.scheduler.setInterval(() => {
      this.runDetached(this.drainOnce());
    }, TRANSCRIPT_SYNC_TICK_INTERVAL_MS);
    this.sweepTimer = this.scheduler.setInterval(() => {
      this.runDetached(this.sweepOnce());
    }, TRANSCRIPT_SYNC_SWEEP_INTERVAL_MS);
    this.runDetached(this.sweepOnce());
  }

  stop(): void {
    this.started = false;
    this.cachedExecutor?.cancelPreparation?.();
    if (this.drainTimer) {
      this.scheduler.clearInterval(this.drainTimer);
      this.drainTimer = null;
    }
    if (this.sweepTimer) {
      this.scheduler.clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
    this.lastDrainGatedLogAt = 0;
    this.live.stop();
    this.opts.stopMaterialize?.();
  }

  refresh(): void {
    if (this.shouldRun()) {
      this.runDetached(this.drainOnce());
    }
  }

  sweepOnce(): Promise<void> {
    return this.sweeper.sweepOnce();
  }

  drainOnce(): Promise<void> {
    if (this.sweeper.isAwaitingStore() && this.opts.getStore()) {
      return this.sweeper.sweepOnce();
    }
    this.logIfDrainGated();
    return this.queue.drainOnce();
  }

  private logIfDrainGated(): void {
    if (this.shouldRun()) {
      return;
    }
    const nowMs = Date.now();
    if (nowMs - this.lastDrainGatedLogAt < DRAIN_GATED_LOG_THROTTLE_MS) {
      return;
    }
    this.lastDrainGatedLogAt = nowMs;
    this.log(
      `drain gated: enabled=${this.opts.isEnabled()} online=${this.opts.isOnline()} tierAllows=${this.tierAllowsSync()} store=${Boolean(this.opts.getStore())}`
    );
  }

  enqueueClaudeHook(payload: TranscriptHookPayload): void {
    this.live.enqueueClaudeHook(payload);
  }

  enqueueActivity(activity: TranscriptLiveActivity): void {
    this.live.enqueueActivity(activity);
  }

  forceSyncOversized(
    externalSessionId: string,
    fileKey: string
  ): Promise<TranscriptForceArchiveResult> {
    const work = this.queue.forceSyncOversized(externalSessionId, fileKey);
    this.inFlight.track(work);
    return work;
  }

  async getStatusSnapshot(): Promise<TranscriptSyncStatusSnapshot> {
    const store = this.opts.getStore();
    const base = {
      enabled: this.opts.isEnabled(),
      online: this.opts.isOnline(),
      tierGate: this.tierGate(),
      storeReady: Boolean(store),
      computeTargetId: this.opts.getComputeTargetId?.() ?? null,
    };
    if (!store) {
      return { ...base, statusCounts: emptyTranscriptStatusCounts() };
    }
    return { ...base, statusCounts: await store.statusCounts() };
  }

  private async enqueueAndDrain(ref: TranscriptFileRef): Promise<void> {
    if (!this.tierAllowsSync()) {
      return;
    }
    const store = this.opts.getStore();
    if (!store) {
      return;
    }
    await observeTranscriptRef(
      this.observe,
      store,
      ref,
      TranscriptSyncClass.Live
    );
    await this.drainOnce();
  }

  quiesce(
    budgetMs: number,
    timerDeps?: QuiesceTimerDeps
  ): Promise<QuiesceOutcome> {
    return this.inFlight.quiesce(budgetMs, timerDeps);
  }

  noteLaneRecoverySignal(): void {
    this.queue.noteLaneRecoverySignal();
  }
}
