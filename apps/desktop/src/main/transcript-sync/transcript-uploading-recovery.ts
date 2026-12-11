import type {
  TranscriptRowIdentity,
  TranscriptSyncStore,
} from "../database/transcript-sync-store.js";
import {
  type TranscriptFingerprint,
  transcriptQueueKey,
} from "./transcript-sync-types.js";

const MAX_FLUSH_RECOVERY_ATTEMPTS = 3;

const MAX_HOST_EXIT_ABANDONED_ROWS = 256;

export type TranscriptUploadingRecoveryDeps = {
  now: () => string;
  log: (message: string) => void;
};

export class TranscriptUploadingRecovery {
  private readonly deps: TranscriptUploadingRecoveryDeps;
  private flushRecoveryAttempts = 0;
  private readonly hostExitAbandoned = new Map<string, TranscriptRowIdentity>();

  constructor(deps: TranscriptUploadingRecoveryDeps) {
    this.deps = deps;
  }

  noteFlushLanded(): void {
    this.flushRecoveryAttempts = 0;
  }

  async recoverFailedFlush(
    store: TranscriptSyncStore,
    batch: readonly TranscriptFingerprint[]
  ): Promise<void> {
    this.flushRecoveryAttempts += 1;
    if (this.flushRecoveryAttempts > MAX_FLUSH_RECOVERY_ATTEMPTS) {
      this.deps.log(
        `transcript batch settle flush failed ${this.flushRecoveryAttempts} time(s) in a row; leaving ${batch.length} row(s) uploading for boot recovery`
      );
      return;
    }
    try {
      const revived = await store.requeueUnsettledBatch(batch, this.deps.now());
      this.deps.log(
        `transcript batch settle flush failed; re-queued ${revived} unsettled row(s) in-process (attempt ${this.flushRecoveryAttempts}/${MAX_FLUSH_RECOVERY_ATTEMPTS})`
      );
    } catch (recoveryError) {
      const message =
        recoveryError instanceof Error
          ? recoveryError.message
          : String(recoveryError);
      this.deps.log(
        `transcript batch settle recovery failed: ${message}; ${batch.length} row(s) left uploading for boot recovery`
      );
    }
  }

  rememberHostExitAbandoned(fp: TranscriptFingerprint): void {
    if (this.hostExitAbandoned.size >= MAX_HOST_EXIT_ABANDONED_ROWS) {
      this.deps.log(
        `transcript host-exit recovery set is full (${MAX_HOST_EXIT_ABANDONED_ROWS}); ${fp.fileKey} left uploading for boot recovery`
      );
      return;
    }
    this.hostExitAbandoned.set(
      transcriptQueueKey(fp.externalSessionId, fp.fileKey),
      { externalSessionId: fp.externalSessionId, fileKey: fp.fileKey }
    );
  }

  async recoverHostExitAbandoned(store: TranscriptSyncStore): Promise<void> {
    if (this.hostExitAbandoned.size === 0) {
      return;
    }
    const submitted = [...this.hostExitAbandoned.entries()];
    try {
      const revived = await store.requeueUnsettledBatch(
        submitted.map(([, identity]) => identity),
        this.deps.now()
      );
      for (const [key] of submitted) {
        this.hostExitAbandoned.delete(key);
      }
      this.deps.log(
        `transcript host-exit recovery re-queued ${revived} of ${submitted.length} stranded row(s)`
      );
    } catch (error) {
      this.deps.log(
        `transcript host-exit recovery failed: ${error instanceof Error ? error.message : String(error)}; retrying ${submitted.length} row(s) on the next drain`
      );
    }
  }
}
