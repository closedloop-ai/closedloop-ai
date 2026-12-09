import { stat } from "node:fs/promises";
import {
  isRecoverableTranscriptSkipReason,
  TranscriptSkipReason,
} from "@repo/api/src/types/transcript-skip-reason-constants";
import type { TranscriptSettle } from "../database/transcript-sync-settle.js";
import type { TranscriptSyncStore } from "../database/transcript-sync-store.js";
import {
  type DesktopTranscriptsClient,
  TranscriptSyncClientError,
} from "../transcript/desktop-transcripts-client.js";
import { TranscriptArchiveOwedCause } from "./transcript-archive-owed.js";
import {
  isBatchMaterializedHarness,
  isoAfter,
  isRedactedArchiveCursorForComputeTarget,
  missingSourceAttemptLimit,
  redactedArchiveCursorTargetId,
  TRANSCRIPT_OVERSIZED_DEAD_LETTER_PREFIX,
  TRANSCRIPT_SOURCE_GONE_DEAD_LETTER_PREFIX,
  TRANSCRIPT_SYNC_MAX_FILE_BYTES,
  type TranscriptFileStat,
  type TranscriptFingerprint,
  transcriptCursorMatchesComputeTarget,
  transcriptRetryDelayMs,
} from "./transcript-sync-types.js";
import {
  type PermanentSkipEmitResult,
  uploadedArchiveFacts,
} from "./transcript-terminal-skip.js";
import { createTerminalSkipSettler } from "./transcript-terminal-skip-settle.js";
import {
  prepareRedactedTranscriptUploadWindow as defaultPrepareUploadWindow,
  TranscriptPreparationError,
  type TranscriptUploadWindow,
} from "./transcript-upload-window.js";

export type TranscriptSyncResult =
  | { kind: "uploaded"; caughtUp: boolean }
  | { kind: "noop" }
  | {
      kind: "skipped";
      reason: string;
      permanent?: boolean;
      permanentCause?: TranscriptSkipReason;
    };

export class TranscriptSyncRevokedError extends Error {
  constructor() {
    super("transcript sync revoked mid-upload");
    this.name = "TranscriptSyncRevokedError";
  }
}

export type TranscriptSyncExecutorDeps = {
  store: TranscriptSyncStore;
  client: DesktopTranscriptsClient;
  getComputeTargetId: () => string | null;
  isSyncStillPermitted?: () => boolean;
  now: () => string;
  log?: (message: string) => void;
  statFile?: (path: string) => Promise<TranscriptFileStat | null>;
  prepareUploadWindow?: (
    path: string,
    rawEndOffset: number,
    signal?: AbortSignal,
    onStreaming?: () => void
  ) => Promise<TranscriptUploadWindow>;
};

export type TranscriptSettleCollector = (settle: TranscriptSettle) => void;

export type TranscriptSyncFileOptions = {
  onStreaming?: () => void;
  bypassSizeCap?: boolean;
  settleCollector?: TranscriptSettleCollector;
  onBytesRequested?: () => void;
  onPlanAnswered?: () => void;
  onWindowPrepared?: (planEndOffset: number, windowSha256: string) => void;
};

export type TranscriptSyncExecutor = {
  cancelPreparation?: () => void;
  syncFile(
    fingerprint: TranscriptFingerprint,
    options?: TranscriptSyncFileOptions
  ): Promise<TranscriptSyncResult>;
  /**
   * ISS-4621: tell the cloud this file is terminally skipped. Returns a
   * {@link PermanentSkipEmitResult}: `{ acked: false }` on transport failure,
   * while offline, or after a consent revocation; `{ acked: true, status }`
   * with the server's authoritative terminal status otherwise. Exposed for the
   * service's consecutive-failure dead-letter, which must not mark a row `dead`
   * until the cloud has been told — otherwise the transcript reads `syncing`
   * forever with no failure reason (the SES-78221 class). Never throws.
   *
   * ISS-4695 (Item 1): the caller inspects `status` — a `Skipped` ack is the
   * permanent dead-letter; an `Uploaded` ack means a verified archive exists
   * (the server refused to mask it), so the row goes `dead` only when that
   * archive is behind this file (ISS-14763).
   *
   * `computeTargetId` pins the skip to the target the FAILED ATTEMPT ran
   * against (the caller snapshots it before the attempt). Without it, a target
   * reconnect between the attempt and this call would record the skip under the
   * NEW target's identity while dead-lettering the local row from the original
   * one — the original target's cloud row would stay `syncing`. A `null`
   * snapshot pins it too (ISS-9884): the attempt ran under no target, so no
   * cloud is told and the answer is `{ acked: false }`. Falling back to the live
   * target would acknowledge the pause under a target the caller never recorded,
   * leaving its row dead under none, where no revival can reach it. Only an
   * OMITTED target reads the live one.
   */
  notifyPermanentSkip(
    fingerprint: TranscriptFingerprint,
    reason: TranscriptSkipReason,
    computeTargetId?: string | null
  ): Promise<PermanentSkipEmitResult>;
};

export async function statTranscriptFile(
  path: string
): Promise<TranscriptFileStat | null> {
  try {
    const s = await stat(path);
    return { size: s.size, birthtimeMs: s.birthtimeMs, mtimeMs: s.mtimeMs };
  } catch {
    return null;
  }
}

function resolvePrefixSha256(
  fp: TranscriptFingerprint,
  computeTargetId: string
): string | undefined {
  if (
    isRedactedArchiveCursorForComputeTarget(
      fp.syncedComputeTargetId,
      computeTargetId
    ) &&
    fp.syncedByteOffset > 0 &&
    fp.syncedSha256
  ) {
    return fp.syncedSha256;
  }
  return undefined;
}

function makeSettleSink(
  store: TranscriptSyncStore,
  collector: TranscriptSettleCollector | undefined
): (settle: TranscriptSettle) => Promise<void> {
  if (collector) {
    return (settle) => {
      collector(settle);
      return Promise.resolve();
    };
  }
  return (settle) => applyTranscriptSettleToStore(store, settle);
}

function applyTranscriptSettleToStore(
  store: TranscriptSyncStore,
  settle: TranscriptSettle
): Promise<void> {
  switch (settle.kind) {
    case "uploaded":
      return store.recordUploaded(settle);
    case "failure":
      return store.recordFailure(settle);
    case "idle":
      return store.markIdle(
        settle.externalSessionId,
        settle.fileKey,
        settle.now
      );
    case "cloudUploaded":
      return store.markCloudUploaded(
        settle.externalSessionId,
        settle.fileKey,
        settle.now,
        settle.computeTargetId
      );
    case "dead":
      return store.markDead(settle);
    default: {
      const exhaustive: never = settle;
      return exhaustive;
    }
  }
}

export function createTranscriptSyncExecutor(
  deps: TranscriptSyncExecutorDeps
): TranscriptSyncExecutor {
  const statFile = deps.statFile ?? statTranscriptFile;
  const prepareUploadWindow =
    deps.prepareUploadWindow ?? defaultPrepareUploadWindow;
  let preparation = new AbortController();
  const { store, client, getComputeTargetId, now } = deps;
  const isSyncStillPermitted = deps.isSyncStillPermitted ?? (() => true);
  const log = deps.log ?? (() => undefined);

  function assertSyncStillPermitted(): void {
    if (!isSyncStillPermitted()) {
      throw new TranscriptSyncRevokedError();
    }
  }

  function assertEgressStillPermitted(attemptComputeTargetId: string): void {
    assertSyncStillPermitted();
    if (getComputeTargetId() !== attemptComputeTargetId) {
      throw new TranscriptSyncRevokedError();
    }
  }

  /**
   * FEA-3476 / PRD-536 D7: tell the cloud a transcript file is terminally,
   * non-retryably skipped (e.g. it exceeds the local size cap) so the read path
   * derives `failedPermanent` instead of a misleading `syncing`.
   *
   * NON-THROWING, ACK-GATED (ISS-4621): returns whether the server acknowledged
   * the skip and, on ack, the server's authoritative terminal status
   * (ISS-4695). Callers dead-letter on an acked `Skipped`, or an acked
   * `Uploaded` whose archive is behind this file (ISS-14763); on
   * `{ acked: false }` they record a retryable failure instead,
   * so the whole terminal transition (skip + dead) is re-attempted on the next
   * drain. Before ISS-4621 the caller dead-lettered FIRST and this call was
   * fire-and-forget — a failed POST then never retried for a gone/unchanged
   * source (a `dead` row is only re-observed when the file CHANGES), leaving the
   * cloud representing the transcript as `syncing` forever. The server call is
   * idempotent on an already-skipped row, so re-attempts are safe.
   */
  async function tryEmitPermanentSkip(
    fp: TranscriptFingerprint,
    computeTargetId: string,
    reason: TranscriptSkipReason
  ): Promise<PermanentSkipEmitResult> {
    if (!isSyncStillPermitted()) {
      return { acked: false };
    }
    try {
      const response = await client.skip({
        computeTargetId,
        externalSessionId: fp.externalSessionId,
        fileKey: fp.fileKey,
        sourceHarness: fp.sourceHarness,
        reason,
      });
      // archive the server refused to mask), dead-lettering the latter only
      // when that archive is behind this file (ISS-14763).
      // ISS-14763: and an `uploaded` archive's end and sha256, when sent.
      return {
        acked: true,
        status: response.status,
        reason: response.permanentFailureReason,
        ...uploadedArchiveFacts(response),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (
        isRecoverableTranscriptSkipReason(reason) &&
        isRejectedSkipReasonError(error)
      ) {
        const fallback = SKEW_FALLBACK_SKIP_REASON[reason];
        log(
          `transcript ${fp.fileKey} skip reason ${reason} rejected by the server (400); falling back to ${fallback}`
        );
        return await tryEmitPermanentSkip(fp, computeTargetId, fallback);
      }
      log(
        `transcript ${fp.fileKey} permanent-skip notification failed (${reason}): ${message}`
      );
      return { acked: false };
    }
  }

  const { settleTerminalSkip } = createTerminalSkipSettler({
    emitSkip: tryEmitPermanentSkip,
    now,
  });

  async function handleMissingSource(
    settle: (settle: TranscriptSettle) => Promise<void>,
    fp: TranscriptFingerprint,
    computeTargetId: string
  ): Promise<TranscriptSyncResult> {
    const nowIso = now();
    if (
      fp.syncedByteOffset > 0 &&
      transcriptCursorMatchesComputeTarget(
        fp.syncedComputeTargetId,
        computeTargetId
      )
    ) {
      await settle({
        kind: "idle",
        externalSessionId: fp.externalSessionId,
        fileKey: fp.fileKey,
        now: nowIso,
      });
      return { kind: "skipped", reason: "file missing" };
    }
    const { reason: missingReason, lastError: missingLastError } =
      missingSourceDescriptor(fp.sourceHarness);
    const missingAttempt = fp.missingSourceCount + 1;
    if (missingAttempt >= missingSourceAttemptLimit(fp.sourceHarness)) {
      const materialized = isBatchMaterializedHarness(fp.sourceHarness);
      const reason = materialized
        ? TranscriptSkipReason.MaterializedSourceUnavailable
        : TranscriptSkipReason.SourceGone;
      const outcome = await settleTerminalSkip(
        settle,
        fp,
        computeTargetId,
        reason,
        {
          missingSourceCount: missingAttempt,
          unacknowledgedError: `${missingLastError}; terminal skip not yet acknowledged`,
          deadReason: `${TRANSCRIPT_SOURCE_GONE_DEAD_LETTER_PREFIX} after ${missingAttempt} attempt(s) (${reason})`,
        }
      );
      if (outcome === "skipped") {
        return {
          kind: "skipped",
          reason: materialized
            ? "materialized source unavailable"
            : "source gone",
          permanent: true,
          permanentCause: materialized
            ? TranscriptSkipReason.MaterializedSourceUnavailable
            : TranscriptSkipReason.SourceGone,
        };
      }
      return { kind: "skipped", reason: missingReason };
    }
    const retryAttempt = fp.retryCount + 1;
    await settle({
      kind: "failure",
      externalSessionId: fp.externalSessionId,
      fileKey: fp.fileKey,
      retryCount: retryAttempt,
      missingSourceCount: missingAttempt,
      dead: false,
      nextAttemptAt: isoAfter(nowIso, transcriptRetryDelayMs(retryAttempt)),
      lastError: missingLastError,
      laneStalledSince: null,
      terminalSkipReason: null,
      terminalSkipComputeTargetId: null,
      now: nowIso,
    });
    return { kind: "skipped", reason: missingReason };
  }

  async function disposeUploadWindow(
    fp: TranscriptFingerprint,
    uploadWindow: TranscriptUploadWindow
  ): Promise<void> {
    try {
      await uploadWindow.dispose();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log(
        `transcript ${fp.fileKey} redacted upload temp cleanup failed: ${message}`
      );
    }
  }

  async function uploadPlanBytes(
    plan: Extract<
      Awaited<ReturnType<typeof client.syncPlan>>,
      { mode: "fullPut" | "multipart" }
    >,
    uploadWindow: TranscriptUploadWindow,
    crc64NvmeBase64: string,
    computeTargetId: string
  ): Promise<void> {
    if (plan.mode === "fullPut") {
      assertEgressStillPermitted(computeTargetId);
      const body = uploadWindow.openRangeStream(0, plan.planEndOffset);
      await client.uploadPut(
        plan.url,
        body,
        plan.planEndOffset,
        crc64NvmeBase64
      );
      return;
    }
    for (const part of plan.parts) {
      assertEgressStillPermitted(computeTargetId);
      const body = uploadWindow.openRangeStream(
        part.offset,
        part.offset + part.byteLength
      );
      await client.uploadPart(part.url, body, part.byteLength);
    }
  }

  async function applyPlan(
    settle: (settle: TranscriptSettle) => Promise<void>,
    fp: TranscriptFingerprint,
    plan: Awaited<ReturnType<typeof client.syncPlan>>,
    computeTargetId: string,
    uploadWindow: TranscriptUploadWindow
  ): Promise<TranscriptSyncResult> {
    const { checksums: windowChecksums, planEndOffset } = uploadWindow;
    if (plan.mode === "noop") {
      const caughtUp = plan.syncedByteOffset >= planEndOffset;
      await settle({
        kind: "uploaded",
        externalSessionId: fp.externalSessionId,
        fileKey: fp.fileKey,
        syncedByteOffset: plan.syncedByteOffset,
        syncedSha256: caughtUp ? windowChecksums.sha256Hex : fp.syncedSha256,
        storedEtag: plan.storedEtag,
        syncedComputeTargetId: redactedArchiveCursorTargetId(computeTargetId),
        caughtUp,
        now: now(),
      });
      return { kind: "noop" };
    }

    await uploadPlanBytes(
      plan,
      uploadWindow,
      windowChecksums.crc64NvmeBase64,
      computeTargetId
    );

    assertEgressStillPermitted(computeTargetId);
    const completed = await client.complete({
      computeTargetId,
      externalSessionId: fp.externalSessionId,
      fileKey: fp.fileKey,
      mode: plan.mode,
      uploadId: plan.mode === "multipart" ? plan.uploadId : undefined,
      planEndOffset,
      sha256: windowChecksums.sha256Hex,
      crc64nvme: windowChecksums.crc64NvmeBase64,
    });

    const caughtUp = completed.syncedByteOffset >= planEndOffset;
    await settle({
      kind: "uploaded",
      externalSessionId: fp.externalSessionId,
      fileKey: fp.fileKey,
      syncedByteOffset: completed.syncedByteOffset,
      syncedSha256: caughtUp ? windowChecksums.sha256Hex : fp.syncedSha256,
      storedEtag: completed.storedEtag,
      syncedComputeTargetId: redactedArchiveCursorTargetId(computeTargetId),
      caughtUp,
      now: now(),
    });
    return { kind: "uploaded", caughtUp };
  }

  async function syncFile(
    fp: TranscriptFingerprint,
    options?: TranscriptSyncFileOptions
  ): Promise<TranscriptSyncResult> {
    const signal = preparation.signal;
    const computeTargetId = getComputeTargetId();
    if (!computeTargetId) {
      throw new Error("no online compute target");
    }

    const settle = makeSettleSink(store, options?.settleCollector);

    assertSyncStillPermitted();

    const claimed = await store.markUploading(
      fp.externalSessionId,
      fp.fileKey,
      now(),
      computeTargetId
    );
    if (!claimed) {
      // answered it, and this attempt runs under another. Nothing was sent
      log(
        `transcript ${fp.fileKey} not attempted: its upload is owed to another compute target`
      );
      return { kind: "skipped", reason: "owed to another compute target" };
    }

    const fileStat = await statFile(fp.sourcePath);
    if (!fileStat) {
      return handleMissingSource(settle, fp, computeTargetId);
    }

    // The whole-file size cap only guards STARTING a runaway upload. It is waived
    // for the per-file user force-archive (`bypassSizeCap`, FEA-3489) and for a
    // resume in progress (`syncedByteOffset > 0`): refusing to finish a resume
    // would strand bytes already committed to the cloud, so the automatic drain
    // carries it to completion too.
    const capWaived =
      options?.bypassSizeCap === true || fp.syncedByteOffset > 0;
    if (fileStat.size > TRANSCRIPT_SYNC_MAX_FILE_BYTES && !capWaived) {
      await settleTerminalSkip(
        settle,
        fp,
        computeTargetId,
        TranscriptSkipReason.TooLarge,
        {
          missingSourceCount: 0,
          unacknowledgedError:
            "file exceeds transcript size cap; terminal skip not yet acknowledged",
          deadReason: `${TRANSCRIPT_OVERSIZED_DEAD_LETTER_PREFIX}: ${fileStat.size} bytes exceeds ${TRANSCRIPT_SYNC_MAX_FILE_BYTES}-byte cap`,
          skippedCause: lineCapCauseKept(fp),
        }
      );
      return { kind: "skipped", reason: "file too large" };
    }

    return uploadVerifiedFile(
      settle,
      fp,
      computeTargetId,
      fileStat,
      signal,
      options
    );
  }

  async function prepareWindow(
    fp: TranscriptFingerprint,
    fileStat: TranscriptFileStat,
    signal: AbortSignal,
    onStreaming?: () => void
  ): Promise<TranscriptUploadWindow | undefined> {
    try {
      if (fileStat.size > 0) {
        return await prepareUploadWindow(
          fp.sourcePath,
          fileStat.size,
          signal,
          onStreaming
        );
      }
      return undefined;
    } catch (error) {
      if (signal.aborted) {
        throw new TranscriptSyncRevokedError();
      }
      throw new TranscriptPreparationError(error);
    }
  }

  async function uploadVerifiedFile(
    settle: (settle: TranscriptSettle) => Promise<void>,
    fp: TranscriptFingerprint,
    computeTargetId: string,
    fileStat: TranscriptFileStat,
    signal: AbortSignal,
    options?: TranscriptSyncFileOptions
  ): Promise<TranscriptSyncResult> {
    const uploadWindow = await prepareWindow(
      fp,
      fileStat,
      signal,
      options?.onStreaming
    );
    if (!uploadWindow || uploadWindow.rawBytesPrepared === 0) {
      if (uploadWindow) {
        await disposeUploadWindow(fp, uploadWindow);
      }
      await settle({
        kind: "idle",
        externalSessionId: fp.externalSessionId,
        fileKey: fp.fileKey,
        now: now(),
      });
      return { kind: "skipped", reason: "no complete line" };
    }
    try {
      const { checksums: windowChecksums, planEndOffset } = uploadWindow;
      options?.onWindowPrepared?.(planEndOffset, windowChecksums.sha256Hex);

      const prefixSha256 = await verifiedPrefixSha256(
        fp,
        computeTargetId,
        uploadWindow
      );
      if (signal.aborted) {
        throw new TranscriptSyncRevokedError();
      }
      // `syncPlan` is the first server egress (ISS-4623).
      assertEgressStillPermitted(computeTargetId);
      const plan = await client.syncPlan({
        computeTargetId,
        externalSessionId: fp.externalSessionId,
        fileKey: fp.fileKey,
        sourceHarness: fp.sourceHarness,
        sourcePathHash: fp.sourcePathHash,
        planEndOffset,
        sha256: windowChecksums.sha256Hex,
        crc64nvme: windowChecksums.crc64NvmeBase64,
        sourceMtime: new Date(fileStat.mtimeMs).toISOString(),
        prefixSha256,
      });
      options?.onPlanAnswered?.();
      if (plan.mode !== "noop") {
        options?.onBytesRequested?.();
      }
      return await applyPlan(settle, fp, plan, computeTargetId, uploadWindow);
    } finally {
      await disposeUploadWindow(fp, uploadWindow);
    }
  }

  async function notifyPermanentSkip(
    fp: TranscriptFingerprint,
    reason: TranscriptSkipReason,
    computeTargetId?: string | null
  ): Promise<PermanentSkipEmitResult> {
    const target =
      computeTargetId === undefined ? getComputeTargetId() : computeTargetId;
    if (!target) {
      return { acked: false };
    }
    // ISS-4695: forward the server's authoritative status; the drain queue's
    // `recordFailure` dead-letters `uploaded` only when the archive is behind.
    return await tryEmitPermanentSkip(fp, target, reason);
  }

  return {
    syncFile,
    notifyPermanentSkip,
    cancelPreparation() {
      preparation.abort();
      preparation = new AbortController();
    },
  };
}

function missingSourceDescriptor(sourceHarness: string): {
  reason: string;
  lastError: string;
} {
  if (isBatchMaterializedHarness(sourceHarness)) {
    return {
      reason: "materialized source not ready",
      lastError: "materialized transcript source not ready",
    };
  }
  return {
    reason: "file missing",
    lastError: "local transcript source missing",
  };
}

function isRejectedSkipReasonError(error: unknown): boolean {
  return error instanceof TranscriptSyncClientError && error.status === 400;
}

const SKEW_FALLBACK_SKIP_REASON: Record<
  TranscriptSkipReason,
  TranscriptSkipReason
> = {
  [TranscriptSkipReason.MaterializedSourceUnavailable]:
    TranscriptSkipReason.SourceGone,
  [TranscriptSkipReason.EnvironmentUnavailable]:
    TranscriptSkipReason.RetriesExhausted,
  [TranscriptSkipReason.TooLarge]: TranscriptSkipReason.TooLarge,
  [TranscriptSkipReason.SourceGone]: TranscriptSkipReason.SourceGone,
  [TranscriptSkipReason.RetriesExhausted]:
    TranscriptSkipReason.RetriesExhausted,
};

/**
 * ISS-14763: the row has `line_over_cap` recorded and the file is over the
 * whole-file cap. The cap's dead-letter keeps that cause rather than erasing
 * it; an `uploaded` answer still settles `cloudUploaded`, since the cloud
 * holds the transcript.
 */
function lineCapCauseKept(
  fp: TranscriptFingerprint
): TranscriptArchiveOwedCause | undefined {
  return fp.archiveOwedCause === TranscriptArchiveOwedCause.LineOverCap
    ? TranscriptArchiveOwedCause.LineOverCap
    : undefined;
}

async function verifiedPrefixSha256(
  fp: TranscriptFingerprint,
  computeTargetId: string,
  uploadWindow: TranscriptUploadWindow
): Promise<string | undefined> {
  const expected = resolvePrefixSha256(fp, computeTargetId);
  if (!expected || fp.syncedByteOffset > uploadWindow.planEndOffset) {
    return undefined;
  }
  if (
    uploadWindow.prefixSha256 &&
    (await uploadWindow.prefixSha256(fp.syncedByteOffset)) !== expected
  ) {
    return undefined;
  }
  return expected;
}
