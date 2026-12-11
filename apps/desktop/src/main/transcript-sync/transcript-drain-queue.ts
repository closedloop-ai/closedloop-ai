import { isRecoverableDbHostExitError } from "../../shared/db-host-exit-error.js";
import type { TranscriptForceArchiveResult } from "../../shared/transcript-read-contract.js";
import { TranscriptSyncStatus } from "../../shared/transcript-sync-status-contract.js";
import {
  permanentSkipSyncReason,
  type SyncLaneBatchEmit,
  transcriptArchiveBatchEvent,
} from "../agent-sync/sync-lane-cloud-health.js";
import type { TranscriptSettle } from "../database/transcript-sync-settle.js";
import type { TranscriptSyncStore } from "../database/transcript-sync-store.js";
import { TranscriptSyncClientError } from "../transcript/desktop-transcripts-client.js";
import {
  isLaneWideTranscriptFailure,
  isPreWindowTranscriptFailure,
  laneWideFailureLog,
  transcriptFailureRetryBudget,
} from "./transcript-failure-classification.js";
import { TranscriptLaneGiveUp } from "./transcript-lane-give-up.js";
import { isTranscriptRefHeld } from "./transcript-observe.js";
import {
  type TranscriptSyncExecutor,
  type TranscriptSyncResult,
  TranscriptSyncRevokedError,
} from "./transcript-sync-executor.js";
import type {
  TranscriptAccountHold,
  TranscriptFileStat,
} from "./transcript-sync-types.js";
import {
  isoAfter,
  TRANSCRIPT_OVERSIZED_DEAD_LETTER_PREFIX,
  TRANSCRIPT_SYNC_MAX_FILE_BYTES,
  type TranscriptFingerprint,
  transcriptLaneStallDelayMs,
  transcriptQueueKey,
  transcriptRetryDelayMs,
} from "./transcript-sync-types.js";
import {
  archiveOwedCauseFor,
  attemptFailureSyncReason,
  classifyTerminalSkip,
  deadLetterLogSuffix,
  isUploadedBehindArchive,
  type TerminalSkipOutcome,
  type TranscriptAttemptEvidence,
  terminalReasonToPersist,
  terminalSkipReasonForBound,
} from "./transcript-terminal-skip.js";
import { TranscriptPreparationError } from "./transcript-upload-window.js";
import { TranscriptUploadingRecovery } from "./transcript-uploading-recovery.js";

const READY_BATCH_LIMIT = 32;

const FORCE_SYNC_MAX_WINDOWS = 8;

export type TranscriptSyncRuntime = {
  store: TranscriptSyncStore;
  executor: TranscriptSyncExecutor;
};

export type TranscriptDrainQueueDeps = {
  shouldRun: () => boolean;
  resolveRuntime: () => TranscriptSyncRuntime | null;
  getComputeTargetId: () => string | null;
  getAccountHold?: () => TranscriptAccountHold | null;
  statFile?: (path: string) => Promise<TranscriptFileStat | null>;
  now: () => string;
  log: (message: string) => void;
  concurrency: number;
  emitSyncBatch?: SyncLaneBatchEmit;
};

export class TranscriptDrainQueue {
  private readonly inFlight = new Set<string>();
  private readonly deps: TranscriptDrainQueueDeps;
  private readonly uploadingRecovery: TranscriptUploadingRecovery;

  private readonly laneGiveUp: TranscriptLaneGiveUp;

  constructor(deps: TranscriptDrainQueueDeps) {
    this.deps = deps;
    this.uploadingRecovery = new TranscriptUploadingRecovery({
      now: () => this.deps.now(),
      log: (message) => this.deps.log(message),
    });
    this.laneGiveUp = new TranscriptLaneGiveUp({
      getStore: () => this.deps.resolveRuntime()?.store ?? null,
      log: (message) => this.deps.log(message),
    });
  }

  async drainOnce(): Promise<void> {
    if (!this.deps.shouldRun()) {
      return;
    }
    const runtime = this.deps.resolveRuntime();
    if (!runtime) {
      return;
    }
    await this.uploadingRecovery.recoverHostExitAbandoned(runtime.store);
    const passComputeTargetId = this.deps.getComputeTargetId();
    if (
      await this.laneGiveUp.holdDrain(
        runtime.store,
        passComputeTargetId,
        this.deps.now()
      )
    ) {
      return;
    }
    if (this.deps.getComputeTargetId() !== passComputeTargetId) {
      this.deps.log(
        "transcript drain pass abandoned: the compute target changed after its revival"
      );
      return;
    }
    if (this.inFlight.size >= this.deps.concurrency) {
      return;
    }
    const ready = await runtime.store.listReady(
      this.deps.now(),
      READY_BATCH_LIMIT,
      passComputeTargetId
    );
    const toRun: TranscriptFingerprint[] = [];
    for (const fp of ready) {
      if (await isRowHeldForAccount(this.deps, fp)) {
        await runtime.store.observe({
          externalSessionId: fp.externalSessionId,
          fileKey: fp.fileKey,
          sourceHarness: fp.sourceHarness,
          sourcePath: fp.sourcePath,
          sourcePathHash: fp.sourcePathHash,
          mtimeMs: fp.lastMtimeMs,
          size: fp.lastSize,
          syncClass: fp.syncClass,
          heldForAccount: true,
          now: this.deps.now(),
        });
        continue;
      }
      if (this.inFlight.size >= this.deps.concurrency) {
        break;
      }
      const key = transcriptQueueKey(fp.externalSessionId, fp.fileKey);
      if (!this.inFlight.has(key)) {
        this.inFlight.add(key);
        toRun.push(fp);
      }
    }
    await this.processReadyBatch(runtime, toRun);
  }

  private async processReadyBatch(
    runtime: TranscriptSyncRuntime,
    rows: TranscriptFingerprint[]
  ): Promise<void> {
    const completed = new Map<TranscriptFingerprint, TranscriptSettle[]>();
    const failures: unknown[] = [];
    let streaming = false;
    let flushing = Promise.resolve();
    const flushCompleted = () => {
      const batch = [...completed];
      completed.clear();
      if (batch.length > 0) {
        flushing = flushing
          .then(() => this.flushSettledBatch(runtime.store, batch))
          .catch((error) => {
            failures.push(error);
          });
      }
    };
    const onStreaming = () => {
      streaming = true;
      flushCompleted();
    };
    const outcomes = await Promise.allSettled(
      rows.map(async (fp) => {
        const settles: TranscriptSettle[] = [];
        try {
          await this.processFile(
            runtime.store,
            runtime.executor,
            fp,
            (settle) => {
              settles.push(settle);
            },
            onStreaming
          );
        } finally {
          completed.set(fp, settles);
          if (streaming) {
            flushCompleted();
          }
        }
      })
    );
    flushCompleted();
    await flushing;
    if (failures.length > 0) {
      throw failures[0];
    }
    const firstRejection = outcomes.find(
      (outcome): outcome is PromiseRejectedResult =>
        outcome.status === "rejected"
    );
    if (firstRejection) {
      throw firstRejection.reason;
    }
  }

  private async flushSettledBatch(
    store: TranscriptSyncStore,
    batch: [TranscriptFingerprint, TranscriptSettle[]][]
  ): Promise<void> {
    const settles = batch.flatMap(([, entries]) => entries);
    try {
      await store.recordBatchSettled(settles);
      if (settles.length > 0) {
        this.uploadingRecovery.noteFlushLanded();
      }
    } catch (flushError) {
      await this.uploadingRecovery.recoverFailedFlush(
        store,
        batch.map(([fp]) => fp)
      );
      throw flushError;
    }
  }

  private async processFile(
    store: TranscriptSyncStore,
    executor: TranscriptSyncExecutor,
    fp: TranscriptFingerprint,
    collectSettle: (settle: TranscriptSettle) => void,
    onStreaming: () => void
  ): Promise<void> {
    const key = transcriptQueueKey(fp.externalSessionId, fp.fileKey);
    const attemptComputeTargetId = this.deps.getComputeTargetId();
    const attempt: TranscriptAttemptEvidence = {
      bytesRequested: false,
      planAnswered: false,
    };
    try {
      const result = await executor.syncFile(fp, {
        settleCollector: collectSettle,
        onStreaming,
        onBytesRequested: () => {
          attempt.bytesRequested = true;
        },
        onPlanAnswered: () => {
          attempt.planAnswered = true;
        },
        onWindowPrepared: (planEndOffset, windowSha256) => {
          attempt.planEndOffset = planEndOffset;
          attempt.windowSha256 = windowSha256;
        },
      });
      this.emitAttemptHealth(result);
      this.noteAttemptAnswered(result, attemptComputeTargetId);
      if (result.kind === "uploaded" && !result.caughtUp) {
        this.deps.log(`transcript ${fp.fileKey} advanced; more to sync`);
      }
    } catch (error) {
      if (error instanceof TranscriptSyncRevokedError) {
        await store.requeueRevoked(
          fp.externalSessionId,
          fp.fileKey,
          this.deps.now()
        );
        this.deps.log(`transcript ${fp.fileKey} upload aborted: sync revoked`);
        return;
      }
      if (isRecoverableDbHostExitError(error)) {
        this.uploadingRecovery.rememberHostExitAbandoned(fp);
        this.deps.log(
          `transcript ${fp.fileKey} upload abandoned: db-host exited mid-upload; retry budget untouched`
        );
        throw error;
      }
      await this.recordFailure(
        store,
        executor,
        fp,
        error,
        "failed",
        attemptComputeTargetId,
        attempt
      );
    } finally {
      this.inFlight.delete(key);
    }
  }

  async forceSyncOversized(
    externalSessionId: string,
    fileKey: string
  ): Promise<TranscriptForceArchiveResult> {
    if (!this.deps.shouldRun()) {
      return { kind: "unavailable" };
    }
    const runtime = this.deps.resolveRuntime();
    if (!runtime) {
      return { kind: "unavailable" };
    }
    const { store, executor } = runtime;
    const key = transcriptQueueKey(externalSessionId, fileKey);
    if (this.inFlight.has(key)) {
      return { kind: "unavailable" };
    }
    this.inFlight.add(key);
    try {
      const ref = { externalSessionId, fileKey };
      let revived = await store.reviveForForcedSync({
        ...ref,
        now: this.deps.now(),
      });
      if (revived === 0 && (await this.isFileOverCapNow(store, ref))) {
        revived = await store.reviveForForcedSync({
          ...ref,
          now: this.deps.now(),
          fileOverCapNow: true,
        });
      }
      if (revived === 0) {
        // Nothing eligible was revived: either there is no revivable row (nothing
        // to do) or the row is dead for a reason the bypass cannot fix (terminal).
        return await this.classifyIneligibleForceSync(store, {
          externalSessionId,
          fileKey,
        });
      }
      const fp = await store.get(externalSessionId, fileKey);
      if (!fp) {
        return { kind: "notFound" };
      }
      return await this.runForcedSyncWindows(store, executor, fp);
    } finally {
      this.inFlight.delete(key);
    }
  }

  /**
   * ISS-14763: the executor caps a file on a fresh stat, while the row's stored
   * size is the last observation, so a file that crossed the cap after it was
   * observed reads under the cap from the row alone. Read only after a revive
   * on the stored size matched nothing. A missing row or a failed stat answers
   * `false`, which leaves the stored size's answer standing.
   */
  private async isFileOverCapNow(
    store: TranscriptSyncStore,
    ref: { externalSessionId: string; fileKey: string }
  ): Promise<boolean> {
    const existing = await store.get(ref.externalSessionId, ref.fileKey);
    if (!existing) {
      return false;
    }
    const fresh = (await this.deps.statFile?.(existing.sourcePath)) ?? null;
    return fresh !== null && fresh.size > TRANSCRIPT_SYNC_MAX_FILE_BYTES;
  }

  /**
   * Resolve the result when `reviveForForcedSync` revived nothing. The store
   * scopes the revive to `forcedSyncRevivableWhere` (the whole-file-cap
   * terminal, or a `failed` `line_over_cap` row at offset 0 over the cap), so a
   * zero count is a row outside that scope
   * (`notFound`) or a `dead` row terminal for a NON-cap reason (`permanent`):
   * the latter must NOT invite a retry the bypass cannot satisfy.
   */
  private async classifyIneligibleForceSync(
    store: TranscriptSyncStore,
    ref: { externalSessionId: string; fileKey: string }
  ): Promise<TranscriptForceArchiveResult> {
    const existing = await store.get(ref.externalSessionId, ref.fileKey);
    const isCapTerminal =
      existing?.lastError?.startsWith(
        TRANSCRIPT_OVERSIZED_DEAD_LETTER_PREFIX
      ) ?? false;
    if (existing?.status === TranscriptSyncStatus.Dead && !isCapTerminal) {
      return {
        kind: "permanent",
        reason: existing.lastError ?? "transcript permanently unavailable",
      };
    }
    return { kind: "notFound" };
  }

  private async runForcedSyncWindows(
    store: TranscriptSyncStore,
    executor: TranscriptSyncExecutor,
    initial: TranscriptFingerprint
  ): Promise<TranscriptForceArchiveResult> {
    const { externalSessionId, fileKey } = initial;
    let latest = initial;
    for (let window = 0; window < FORCE_SYNC_MAX_WINDOWS; window += 1) {
      const attemptComputeTargetId = this.deps.getComputeTargetId();
      const attempt: TranscriptAttemptEvidence = {
        bytesRequested: false,
        planAnswered: false,
      };
      let result: TranscriptSyncResult;
      try {
        result = await executor.syncFile(latest, {
          bypassSizeCap: true,
          onBytesRequested: () => {
            attempt.bytesRequested = true;
          },
          onPlanAnswered: () => {
            attempt.planAnswered = true;
          },
          onWindowPrepared: (planEndOffset, windowSha256) => {
            attempt.planEndOffset = planEndOffset;
            attempt.windowSha256 = windowSha256;
          },
        });
      } catch (error) {
        if (error instanceof TranscriptSyncRevokedError) {
          await store.requeueRevoked(
            externalSessionId,
            fileKey,
            this.deps.now()
          );
          this.deps.log(
            `transcript ${fileKey} force-sync aborted: sync revoked`
          );
          return { kind: "failed", reason: "sync revoked" };
        }
        return await this.recordFailure(
          store,
          executor,
          latest,
          error,
          "force-sync",
          attemptComputeTargetId,
          attempt
        );
      }
      this.noteAttemptAnswered(result, attemptComputeTargetId);
      if (result.kind === "noop") {
        return { kind: "noop" };
      }
      if (result.kind === "skipped") {
        this.emitAttemptHealth(result);
        return result.permanent
          ? { kind: "permanent", reason: result.reason }
          : { kind: "failed", reason: result.reason };
      }
      if (result.caughtUp) {
        this.emitAttemptHealth(result);
        return { kind: "uploaded", caughtUp: true };
      }
      this.emitAttemptHealth(result);
      const next = await store.get(externalSessionId, fileKey);
      if (!next) {
        return { kind: "uploaded", caughtUp: false };
      }
      latest = next;
    }
    return { kind: "uploaded", caughtUp: false };
  }

  /**
   * Advance the shared retry ladder for ONE upload exception and map it to a
   * `failed` (retryable) result. Both entry points settle failures here so the
   * backoff, the dead-letter threshold, and the FEA-3555 missing-source reset
   * cannot drift apart; `label` only distinguishes the two in the log line.
   *
   * The row is left `queued`/`failed` (dead-lettered only once the consecutive-
   * failure threshold is hit, and, per ISS-4621, only once the cloud answered
   * the terminal skip: `skipped`, whose reason ISS-9884 picks from the bound
   * that fired, or `uploaded` for an archive behind this file, ISS-14763, where
   * no skip is recorded and the reason is the lane's own); because any
   * committed bytes advanced `syncedByteOffset`, even a later automatic drain
   * resumes past the cap rather than re-dead-lettering.
   */
  private async recordFailure(
    store: TranscriptSyncStore,
    executor: TranscriptSyncExecutor,
    fp: TranscriptFingerprint,
    error: unknown,
    label: "failed" | "force-sync",
    attemptComputeTargetId: string | null,
    attempt: TranscriptAttemptEvidence
  ): Promise<TranscriptForceArchiveResult> {
    const message = error instanceof Error ? error.message : String(error);
    const nowIso = this.deps.now();
    const laneWide = isLaneWideTranscriptFailure(error);
    const preWindow = isPreWindowTranscriptFailure(error, attempt);
    const wallClockBound = laneWide || preWindow;
    const { stalledSince, retryCount, deadEligible, terminalUsesClock } =
      transcriptFailureRetryBudget(fp, wallClockBound, nowIso);
    this.laneGiveUp.noteFailure({
      error,
      laneWide,
      stalledSince,
      now: nowIso,
      computeTargetId: attemptComputeTargetId,
    });
    // other terminal path: the row goes `dead` only once the cloud answered
    // the terminal skip for the bound that fired (ISS-9884:
    // lane-wide wall clock), with `skipped`, or with `uploaded` for an archive
    // behind this file (ISS-14763, below). Before ISS-4621, the generic
    // and each of its three outcomes settles the row DIFFERENTLY, as in
    // `transcript-terminal-skip-settle.ts`, so the two terminal paths cannot
    //    re-armed as a stranded blob. The exception is an archive behind this
    //    file (`behindArchive` below, ISS-14763): that row dead-letters with
    //    the cause.
    const terminalSkip: TerminalSkipOutcome = deadEligible
      ? await classifyTerminalSkip(
          executor,
          fp,
          attemptComputeTargetId,
          terminalSkipReasonForBound(terminalUsesClock)
        )
      : { kind: "unacknowledged" };
    // ISS-14763: the `uploaded` answer names the archive the cloud holds. When
    // its sha256 is not this attempt's window, it ends before the window, or
    // (when the answer cannot tell) the row's evidence says it is behind, it
    // is not this file, and settling `cloudUploaded` would report it as the
    // whole file and freeze it. It dead-letters with the cause instead; a file
    // change revives it. Otherwise it settles uploaded.
    const preparationFailed = error instanceof TranscriptPreparationError;
    const behindArchive =
      !preparationFailed &&
      isUploadedBehindArchive(
        terminalSkip,
        fp,
        attemptComputeTargetId,
        attempt
      );
    if (
      terminalSkip.kind === "uploaded" &&
      !preparationFailed &&
      !behindArchive
    ) {
      await store.markCloudUploaded(
        fp.externalSessionId,
        fp.fileKey,
        nowIso,
        attemptComputeTargetId
      );
      this.laneGiveUp.noteLaneAnswered(attemptComputeTargetId);
      this.deps.log(
        label === "force-sync"
          ? `transcript ${fp.fileKey} force-sync settled uploaded (cloud holds a verified archive)`
          : `transcript ${fp.fileKey} settled uploaded (cloud holds a verified archive)`
      );
      return { kind: "uploaded", caughtUp: true };
    }
    const dead = terminalSkip.kind === "skipped" || behindArchive;
    this.deps.emitSyncBatch?.(
      transcriptArchiveBatchEvent({
        failed: true,
        dead,
        // ISS-9884: a dead letter the cloud skipped reports the terminal reason
        // it acknowledged, through the same fold the per-attempt permanent skip
        // failure, a dead letter over an archive behind this file (ISS-14763)
        // included, keeps the status the server answered with: collapsing a 401,
        reason:
          terminalSkip.kind === "skipped"
            ? permanentSkipSyncReason(terminalSkip.reason ?? undefined)
            : attemptFailureSyncReason(error),
      })
    );
    await store.recordFailure({
      externalSessionId: fp.externalSessionId,
      fileKey: fp.fileKey,
      retryCount,
      missingSourceCount: 0,
      dead,
      nextAttemptAt: dead
        ? null
        : isoAfter(
            nowIso,
            wallClockBound
              ? transcriptLaneStallDelayMs({
                  stalledSinceMs: Date.parse(stalledSince),
                  nowMs: Date.parse(nowIso),
                  retryAfterMs:
                    error instanceof TranscriptSyncClientError
                      ? error.retryAfterMs
                      : undefined,
                })
              : transcriptRetryDelayMs(retryCount)
          ),
      lastError: message,
      laneStalledSince: stalledSince,
      // ISS-9884: the reason this dead-letter carries: on a `skipped` answer
      // the one the cloud RECORDED, so the local verdict reads the terminal the
      // cloud will serve; on an `uploaded` answer behind this file (ISS-14763)
      // the cloud recorded no skip and it is the lane's own, from the bound
      // that fired. Null on every non-dead arm: a row still on the ladder has
      // no terminal to name.
      terminalSkipReason: terminalReasonToPersist(
        terminalSkip,
        behindArchive,
        terminalUsesClock
      ),
      // And the target whose cloud answered it: the only identity the lane
      // the skip under exactly this snapshot or not at all, so the answer that
      // made it dead (a `skipped` one, or an `uploaded` one that reads behind
      // this file) was given under it and it is never null here.
      terminalSkipComputeTargetId: dead ? attemptComputeTargetId : null,
      // ISS-14763: an attempt the cloud asked for bytes records it, so a later
      // attempt, or one after a restart, still knows the archive is behind.
      ...archiveOwedCauseFor(
        fp.archiveOwedCause,
        behindArchive,
        attempt.bytesRequested,
        attemptComputeTargetId
      ),
      now: nowIso,
    });
    this.deps.log(
      laneWideFailureLog(
        label,
        fp.fileKey,
        message,
        laneWide,
        retryCount,
        deadLetterLogSuffix(deadEligible, dead)
      )
    );
    return { kind: "failed", reason: message };
  }

  private emitAttemptHealth(result: TranscriptSyncResult): void {
    if (result.kind === "uploaded") {
      this.deps.emitSyncBatch?.(transcriptArchiveBatchEvent({ failed: false }));
      return;
    }
    if (result.kind === "skipped" && result.permanent) {
      this.deps.emitSyncBatch?.(
        transcriptArchiveBatchEvent({
          failed: true,
          dead: true,
          reason: permanentSkipSyncReason(result.permanentCause),
        })
      );
    }
  }

  noteLaneRecoverySignal(): void {
    this.laneGiveUp.noteLaneRecoverySignal();
  }

  private noteAttemptAnswered(
    result: TranscriptSyncResult,
    computeTargetId: string | null
  ): void {
    if (result.kind === "uploaded" || result.kind === "noop") {
      this.laneGiveUp.noteLaneAnswered(computeTargetId);
    }
  }
}

async function isRowHeldForAccount(
  deps: TranscriptDrainQueueDeps,
  fp: TranscriptFingerprint
): Promise<boolean> {
  const hold = deps.getAccountHold?.() ?? null;
  if (hold === null || !hold.isHeld(null)) {
    return false;
  }
  if (fp.lastMtimeMs === null) {
    return isTranscriptRefHeld(hold, fp, null);
  }
  const fresh = (await deps.statFile?.(fp.sourcePath)) ?? null;
  const stat: TranscriptFileStat = {
    mtimeMs: fp.lastMtimeMs,
    size: fp.lastSize ?? 0,
    ...(fresh?.birthtimeMs === undefined
      ? {}
      : { birthtimeMs: fresh.birthtimeMs }),
  };
  return isTranscriptRefHeld(hold, fp, stat);
}
