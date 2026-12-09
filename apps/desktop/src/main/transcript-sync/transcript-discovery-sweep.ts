import { stat } from "node:fs/promises";
import { TranscriptSyncClass } from "../../shared/transcript-sync-status-contract.js";
import type {
  TranscriptRowIdentity,
  TranscriptSyncStore,
} from "../database/transcript-sync-store.js";
import {
  classifyAccessError,
  PathReadability,
} from "../util/path-readability.js";
import { importHealthEventForMaterializeRejection } from "./opencode-materialize-outcome.js";
import {
  observeTranscriptRef,
  type TranscriptObserveDeps,
} from "./transcript-observe.js";
import type { TranscriptSyncServiceOptions } from "./transcript-sync-options.js";
import {
  TRANSCRIPT_UPLOAD_LEASE_MS,
  type TranscriptFileRef,
} from "./transcript-sync-types.js";

export type TranscriptDiscoverySweeperDeps = {
  opts: TranscriptSyncServiceOptions;
  observe: TranscriptObserveDeps;
  tierAllowsSync: () => boolean;
  now: () => string;
  log: (message: string) => void;
  concurrency: number;
  drainOnce: () => Promise<void>;
};

export class TranscriptDiscoverySweeper {
  private redriven = false;
  private tierSuppressedLogged = false;
  private awaitingStore = false;

  private readonly deps: TranscriptDiscoverySweeperDeps;

  private readonly claimableFrom: string;

  constructor(deps: TranscriptDiscoverySweeperDeps) {
    this.deps = deps;
    this.claimableFrom = deps.now();
  }

  async sweepOnce(): Promise<void> {
    const { opts } = this.deps;
    if (!opts.isEnabled()) {
      return;
    }
    const store = opts.getStore();
    if (!store) {
      this.awaitingStore = true;
      return;
    }
    this.awaitingStore = false;
    await this.reclaimExpiredUploadLeases(store);
    await this.rearmStrandedBlobs(store);
    if (!this.deps.tierAllowsSync()) {
      if (!this.tierSuppressedLogged) {
        this.tierSuppressedLogged = true;
        this.deps.log(
          "transcript sweep suppressed by consent tier; queue not grown"
        );
      }
      return;
    }
    this.tierSuppressedLogged = false;
    await this.rearmOwedArchives(store);
    await this.runOneShotRedrive();
    await this.runMaterialize();
    const refs = await opts.discover();
    const skipped = await this.observeRefsBounded(store, refs);
    this.deps.log(
      skipped > 0
        ? `transcript sweep observed ${refs.length - skipped} of ${refs.length} file(s) (${skipped} skipped)`
        : `transcript sweep observed ${refs.length} file(s)`
    );
    await this.deps.drainOnce();
  }

  isAwaitingStore(): boolean {
    return this.awaitingStore;
  }

  private async reclaimExpiredUploadLeases(
    store: TranscriptSyncStore
  ): Promise<void> {
    const revived = await this.runRecovery(
      "expired upload-lease recovery",
      () =>
        store.requeueExpiredUploadLeases({
          now: this.deps.now(),
          leaseMs: TRANSCRIPT_UPLOAD_LEASE_MS,
          claimableFrom: this.claimableFrom,
        })
    );
    if (revived !== null && revived > 0) {
      this.deps.log(
        `transcript sync reclaimed ${revived} expired upload lease(s)`
      );
    }
  }

  private async runRecovery(
    label: string,
    run: () => Promise<number>
  ): Promise<number | null> {
    try {
      return await run();
    } catch (error) {
      this.deps.log(
        `transcript ${label} failed: ${error instanceof Error ? error.message : String(error)}`
      );
      return null;
    }
  }

  private async rearmStrandedBlobs(store: TranscriptSyncStore): Promise<void> {
    const rearmed = await this.runRecovery("stranded-blob recovery", () =>
      store.requeueStrandedMissingBlobs({
        now: this.deps.now(),
        computeTargetId: this.deps.observe.getComputeTargetId(),
      })
    );
    if (rearmed !== null && rearmed > 0) {
      this.deps.log(
        `transcript sync re-armed ${rearmed} stranded missing-blob row(s)`
      );
    }
  }

  /**
   * ISS-14763: re-queue, once, the rows an earlier build left stuck behind their
   * cloud archive. BELOW the consent-tier gate, for the reason
   * {@link runOneShotRedrive} gives: a closed tier would leave a re-queued row
   * queued with its re-arm spent. And only under a known compute target, since
   * the re-arm is scoped to the target the stuck state belongs to. The
   * one-shot latch is the row's own persisted flag, cleared in the re-queue
   * write, so neither a closed tier, an offline sweep nor a restart burns it.
   */
  private async rearmOwedArchives(store: TranscriptSyncStore): Promise<void> {
    const computeTargetId = this.deps.observe.getComputeTargetId();
    if (!computeTargetId) {
      return;
    }
    const rearmed = await this.runRecovery(
      "owed-archive re-arm",
      async () =>
        (await store.requeueOwedArchiveRearms({
          now: this.deps.now(),
          computeTargetId,
        })) + (await this.rearmOffsetZero(store, computeTargetId))
    );
    if (rearmed !== null && rearmed > 0) {
      this.deps.log(
        `transcript sync re-armed ${rearmed} row(s) behind their cloud archive`
      );
    }
  }

  /**
   * ISS-14763: the owed rows
   * idle at offset 0, page by page. Only the source file separates a line over
   * the ceiling from an ISS-4815 missing source: a file that exists and is
   * non-empty is re-queued, and a missing or empty one keeps its row as it was
   * and only loses the owed flag. A row whose source cannot be judged (an
   * untrusted path, or a stat error other than ENOENT) is left flagged for the
   * next sweep and skipped for this one. The walk pages by key past the last
   * row it read, so those rows never hide the ones behind them, and it ends on
   * the first empty page.
   */
  private async rearmOffsetZero(
    store: TranscriptSyncStore,
    computeTargetId: string
  ): Promise<number> {
    let requeued = 0;
    let after: TranscriptRowIdentity | null = null;
    for (;;) {
      const page = await store.listOffsetZeroRearmCandidates(
        computeTargetId,
        after
      );
      const last = page.at(-1);
      if (!last) {
        return requeued;
      }
      after = {
        externalSessionId: last.externalSessionId,
        fileKey: last.fileKey,
      };
      const present: TranscriptRowIdentity[] = [];
      const absent: TranscriptRowIdentity[] = [];
      for (const candidate of page) {
        const key = {
          externalSessionId: candidate.externalSessionId,
          fileKey: candidate.fileKey,
        };
        const source = await this.probeSource(candidate.sourcePath);
        if (source === PathReadability.Readable) {
          present.push(key);
        } else if (source === PathReadability.Absent) {
          absent.push(key);
        }
      }
      const settled = await store.settleOffsetZeroRearms({
        now: this.deps.now(),
        computeTargetId,
        present,
        absent,
      });
      requeued += settled.requeued;
    }
  }

  /**
   * `Readable` for a non-empty file; `Absent` only when its absence is
   * confirmed (ENOENT, or a stat that reads 0 bytes). Anything else, an
   * untrusted path or another stat error included, is not an answer, so the
   * row keeps its owed flag for the next sweep.
   */
  private async probeSource(sourcePath: string): Promise<PathReadability> {
    const trusted = this.deps.opts.resolveTrustedTranscriptPath(sourcePath);
    if (!trusted) {
      return PathReadability.Unknown;
    }
    try {
      const found = await stat(trusted);
      return found.size > 0 ? PathReadability.Readable : PathReadability.Absent;
    } catch (error) {
      return classifyAccessError(error) === PathReadability.Absent
        ? PathReadability.Absent
        : PathReadability.Unknown;
    }
  }

  private async runOneShotRedrive(): Promise<void> {
    if (this.redriven) {
      return;
    }
    this.redriven = true;
    if (!this.deps.opts.redriveOnStart) {
      return;
    }
    const redriven = await this.deps.opts.redriveOnStart();
    if (redriven > 0) {
      this.deps.log(`transcript sync redrove ${redriven} dead-lettered row(s)`);
    }
  }

  private async runMaterialize(): Promise<void> {
    if (!this.deps.opts.materialize) {
      return;
    }
    try {
      await this.deps.opts.materialize();
    } catch (error) {
      this.deps.log(
        `transcript materialize failed: ${error instanceof Error ? error.message : String(error)}`
      );
      const kind = importHealthEventForMaterializeRejection(error);
      if (kind) {
        try {
          this.deps.opts.noteMaterializeOutcome?.(kind);
        } catch {}
      }
    }
  }

  private async observeRefsBounded(
    store: TranscriptSyncStore,
    refs: TranscriptFileRef[]
  ): Promise<number> {
    const batchSize = Math.max(1, this.deps.concurrency);
    let skipped = 0;
    for (let start = 0; start < refs.length; start += batchSize) {
      const batch = refs.slice(start, start + batchSize);
      await Promise.all(
        batch.map(async (ref) => {
          try {
            await observeTranscriptRef(
              this.deps.observe,
              store,
              ref,
              TranscriptSyncClass.Backfill
            );
          } catch (error) {
            skipped += 1;
            const message =
              error instanceof Error ? error.message : String(error);
            this.deps.log(
              `transcript sweep skipped ${ref.sourcePath} (${ref.externalSessionId}/${ref.fileKey}): ${message}`
            );
          }
        })
      );
    }
    return skipped;
  }
}
