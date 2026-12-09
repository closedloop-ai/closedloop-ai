import {
  type TranscriptCompleteRequest,
  type TranscriptCompleteResponse,
  type TranscriptSkipRequest,
  type TranscriptSkipResponse,
  type TranscriptSyncPlanRequest,
  type TranscriptSyncPlanResponse,
  type TranscriptUploadPart,
  TranscriptUploadStatus,
} from "@repo/api/src/types/desktop-transcripts";
import { Result } from "@repo/api/src/types/result";
import { toKnownTranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { type TransactionClient, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { resolveByAnyIndexKey } from "@/lib/index-key-lookup";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import { resolveSkipReasonPrecedence } from "./skip-reason-precedence";
import type { TranscriptCompleteWrite } from "./transcript-complete-receipt";
import { projectedIdentityColumns } from "./transcript-index-keys";
import { decideSyncPlan, type SyncPlanDecision } from "./transcript-plan";
import {
  type TranscriptRateLimiter,
  transcriptRateLimiter,
} from "./transcript-rate-limit";
import {
  type AuthContext,
  advisoryLockKeySql,
  authorizeTranscriptRequest,
  type FileIdentity,
  identityWhere,
  lockKey,
  type ResolvedDeps,
} from "./transcript-request-context";
import {
  failAndAbort,
  isUploadedMatch,
  markFailed,
  noopResult,
  TRANSCRIPT_SYNC_ROW_SELECT,
  type TranscriptPlanRowData,
  type TranscriptSyncRow,
  uploadedSkipResponse,
  upsertPlanRow,
} from "./transcript-row";
import { defaultS3Port, type TranscriptS3Port } from "./transcript-s3-port";
import {
  isStorageNotConfiguredError,
  isUpstreamS3Rejection,
} from "./transcript-s3-rejection";
import type { TranscriptSkipWrite } from "./transcript-skip-receipt";
import { TranscriptSyncErrorReason } from "./transcript-sync-error-reason";

const STALE_UPLOAD_MS = 24 * 60 * 60 * 1000;

const PLAN_TX_TIMEOUT_MS = 30_000;

type PlanResult = Result<TranscriptSyncPlanResponse, TranscriptSyncErrorReason>;
type CompleteResult = Result<
  TranscriptCompleteResponse,
  TranscriptSyncErrorReason
>;
type SkipResult = Result<TranscriptSkipResponse, TranscriptSyncErrorReason>;

export type TranscriptServiceDeps = {
  s3?: TranscriptS3Port;
  now?: () => number;
  rateLimiter?: TranscriptRateLimiter;
};

type PlanSyncInput = AuthContext & {
  request: TranscriptSyncPlanRequest;
  deps?: TranscriptServiceDeps;
};

type CompleteInput = AuthContext & {
  request: TranscriptCompleteRequest;
  deps?: TranscriptServiceDeps;
};

type SkipInput = AuthContext & {
  request: TranscriptSkipRequest;
  deps?: TranscriptServiceDeps;
};

type PlanContext = {
  syncedOffset: number;
  storedEtag: string | null;
  prefixConsistent: boolean;
  sessionDetailId: string | null;
};

function resolveDeps(deps?: TranscriptServiceDeps): ResolvedDeps {
  return {
    s3: deps?.s3 ?? defaultS3Port,
    now: deps?.now ?? Date.now,
    rateLimiter: deps?.rateLimiter ?? transcriptRateLimiter,
  };
}

async function runTranscriptTx<T>(
  identity: FileIdentity,
  label: string,
  fn: (tx: TransactionClient) => Promise<Result<T, TranscriptSyncErrorReason>>
): Promise<Result<T, TranscriptSyncErrorReason>> {
  try {
    return await withDb.tx(fn, { timeout: PLAN_TX_TIMEOUT_MS });
  } catch (error) {
    log.warn(label, {
      computeTargetId: identity.computeTargetId,
      externalSessionId: identity.externalSessionId,
      fileKey: identity.fileKey,
      error,
    });
    return Result.err(
      classifyUpstreamFailure(error) ??
        TranscriptSyncErrorReason.UpstreamUnavailable
    );
  }
}

async function resolveSessionDetailId(
  tx: TransactionClient,
  computeTargetId: string,
  externalSessionId: string
): Promise<string | null> {
  const match = await resolveByAnyIndexKey(externalSessionId, (candidate) =>
    tx.sessionDetail.findUnique({
      where: {
        computeTargetId_externalSessionId: {
          computeTargetId,
          externalSessionId: candidate,
        },
      },
      select: { artifactId: true },
    })
  );
  return match?.record.artifactId ?? null;
}

async function loadPlanContext(
  tx: TransactionClient,
  request: TranscriptSyncPlanRequest,
  row: TranscriptSyncRow | null
): Promise<PlanContext> {
  const syncedOffset = row ? Number(row.syncedByteOffset) : 0;
  const storedEtag = row?.storedEtag ?? null;
  const storedObjectSha = row?.rawSha256 ?? null;
  const sessionDetailId =
    row?.sessionDetailId ??
    (await resolveSessionDetailId(
      tx,
      request.computeTargetId,
      request.externalSessionId
    ));
  const prefixConsistent =
    request.prefixSha256 != null &&
    storedObjectSha != null &&
    storedEtag != null &&
    request.prefixSha256 === storedObjectSha &&
    request.planEndOffset >= syncedOffset;
  return { syncedOffset, storedEtag, prefixConsistent, sessionDetailId };
}

function planResponseSyncedOffset(
  decision: SyncPlanDecision,
  ctx: PlanContext
): number {
  return decision.mode === "multipartAppend" ? ctx.syncedOffset : 0;
}

async function resumeMultipart(params: {
  s3: TranscriptS3Port;
  objectKey: string;
  uploadId: string;
  decision: SyncPlanDecision;
  storedEtag: string | null;
}): Promise<{ copiedPartEtag?: string; parts: TranscriptUploadPart[] } | null> {
  const { s3, objectKey, uploadId, decision, storedEtag } = params;
  if (decision.mode === "fullPut") {
    return null;
  }

  const intended = new Map<
    number,
    { byteLength: number; offset: number; kind: "copy" | "put" }
  >();
  if (decision.mode === "multipartAppend") {
    intended.set(1, {
      byteLength: decision.copyByteLength,
      offset: 0,
      kind: "copy",
    });
  }
  for (const part of decision.parts) {
    intended.set(part.partNumber, {
      byteLength: part.byteLength,
      offset: part.offset,
      kind: "put",
    });
  }

  const uploaded = await s3.listParts({ key: objectKey, uploadId });
  const uploadedByNumber = new Map(
    uploaded.map((part) => [part.partNumber, part])
  );
  for (const part of uploaded) {
    const match = intended.get(part.partNumber);
    if (!match || (part.size != null && part.size !== match.byteLength)) {
      return null;
    }
  }

  let copiedPartEtag: string | undefined;
  const missing: TranscriptUploadPart[] = [];
  for (const [partNumber, part] of intended) {
    const already = uploadedByNumber.get(partNumber);
    if (part.kind === "copy") {
      if (already) {
        copiedPartEtag = already.etag;
        continue;
      }
      if (!storedEtag) {
        return null;
      }
      const copy = await s3.copyPart({
        key: objectKey,
        uploadId,
        partNumber,
        sourceKey: objectKey,
        ifMatchEtag: storedEtag,
      });
      copiedPartEtag = copy.etag;
      continue;
    }
    if (!already) {
      const url = await s3.presignUploadPart({
        key: objectKey,
        uploadId,
        partNumber,
      });
      missing.push({
        partNumber,
        offset: part.offset,
        byteLength: part.byteLength,
        url,
      });
    }
  }
  return { copiedPartEtag, parts: missing };
}

function presignParts(
  s3: TranscriptS3Port,
  objectKey: string,
  uploadId: string,
  decision: Extract<
    SyncPlanDecision,
    { mode: "multipartFresh" | "multipartAppend" }
  >
): Promise<TranscriptUploadPart[]> {
  return Promise.all(
    decision.parts.map(async (part) => ({
      partNumber: part.partNumber,
      offset: part.offset,
      byteLength: part.byteLength,
      url: await s3.presignUploadPart({
        key: objectKey,
        uploadId,
        partNumber: part.partNumber,
      }),
    }))
  );
}

async function attemptResume(params: {
  tx: TransactionClient;
  s3: TranscriptS3Port;
  now: () => number;
  request: TranscriptSyncPlanRequest;
  row: TranscriptSyncRow;
  pendingUploadId: string;
  objectKey: string;
  ctx: PlanContext;
}): Promise<PlanResult | null> {
  const { tx, s3, now, request, row, pendingUploadId, objectKey, ctx } = params;
  const ageMs = row.pendingUploadStartedAt
    ? now() - row.pendingUploadStartedAt.getTime()
    : Number.POSITIVE_INFINITY;

  if (ageMs <= STALE_UPLOAD_MS) {
    const decision = decideSyncPlan({
      planEndOffset: request.planEndOffset,
      syncedOffset: ctx.syncedOffset,
      prefixConsistent: ctx.prefixConsistent,
    });
    const resumed = await resumeMultipart({
      s3,
      objectKey,
      uploadId: pendingUploadId,
      decision,
      storedEtag: ctx.storedEtag,
    }).catch(() => null);
    if (resumed) {
      await tx.sessionTranscript.update({
        where: { id: row.id },
        data: { lastObservedAt: new Date(now()) },
        select: { id: true },
      });
      return Result.ok({
        mode: "multipart",
        uploadId: pendingUploadId,
        copiedPartEtag: resumed.copiedPartEtag,
        parts: resumed.parts,
        planEndOffset: request.planEndOffset,
        syncedByteOffset: planResponseSyncedOffset(decision, ctx),
        storedEtag: ctx.storedEtag,
      });
    }
  }

  await s3
    .abortMultipartUpload({ key: objectKey, uploadId: pendingUploadId })
    .catch(() => undefined);
  return null;
}

async function buildFreshPlan(params: {
  tx: TransactionClient;
  s3: TranscriptS3Port;
  now: () => number;
  organizationId: string;
  request: TranscriptSyncPlanRequest;
  objectKey: string;
  ctx: PlanContext;
}): Promise<PlanResult> {
  const { tx, s3, now, organizationId, request, objectKey, ctx } = params;
  const decision = decideSyncPlan({
    planEndOffset: request.planEndOffset,
    syncedOffset: ctx.syncedOffset,
    prefixConsistent: ctx.prefixConsistent,
  });

  const persistBase: Omit<
    TranscriptPlanRowData,
    "pendingUploadId" | "pendingUploadStartedAt"
  > = {
    organizationId,
    sourceHarness: request.sourceHarness,
    objectStorageKey: objectKey,
    uploadStatus: TranscriptUploadStatus.Uploading,
    sourcePathHash: request.sourcePathHash,
    sourceMtime:
      request.sourceMtime === undefined ? null : new Date(request.sourceMtime),
    lastObservedAt: new Date(now()),
    sessionDetailId: ctx.sessionDetailId,
  };

  if (decision.mode === "fullPut") {
    const url = await s3.presignPutObject({
      key: objectKey,
      checksumCrc64Nvme: request.crc64nvme,
    });
    await upsertPlanRow(tx, request, {
      ...persistBase,
      pendingUploadId: null,
      pendingUploadStartedAt: null,
    });
    return Result.ok({
      mode: "fullPut",
      url,
      planEndOffset: request.planEndOffset,
      syncedByteOffset: 0,
      storedEtag: ctx.storedEtag,
    });
  }

  const { uploadId } = await s3.createMultipartUpload(objectKey);
  let copiedPartEtag: string | undefined;
  if (decision.mode === "multipartAppend") {
    if (!ctx.storedEtag) {
      await s3.abortMultipartUpload({ key: objectKey, uploadId });
      return Result.err(TranscriptSyncErrorReason.StaleUpload);
    }
    const copy = await s3.copyPart({
      key: objectKey,
      uploadId,
      partNumber: 1,
      sourceKey: objectKey,
      ifMatchEtag: ctx.storedEtag,
    });
    copiedPartEtag = copy.etag;
  }
  const parts = await presignParts(s3, objectKey, uploadId, decision);
  await upsertPlanRow(tx, request, {
    ...persistBase,
    pendingUploadId: uploadId,
    pendingUploadStartedAt: new Date(now()),
  });
  return Result.ok({
    mode: "multipart",
    uploadId,
    copiedPartEtag,
    parts,
    planEndOffset: request.planEndOffset,
    syncedByteOffset: planResponseSyncedOffset(decision, ctx),
    storedEtag: ctx.storedEtag,
  });
}

async function completeMultipartStep(params: {
  tx: TransactionClient;
  s3: TranscriptS3Port;
  row: TranscriptSyncRow;
  request: TranscriptCompleteRequest;
  objectKey: string;
  uploadId: string;
}): Promise<CompleteResult | null> {
  const { tx, s3, row, request, objectKey, uploadId } = params;
  const parts = await s3.listParts({ key: objectKey, uploadId });
  if (parts.length === 0) {
    await markFailed(tx, row.id);
    return Result.err(TranscriptSyncErrorReason.StaleUpload);
  }
  try {
    await s3.completeMultipartUpload({
      key: objectKey,
      uploadId,
      parts: parts.map((part) => ({
        partNumber: part.partNumber,
        etag: part.etag,
        checksumCrc64Nvme: part.checksumCrc64Nvme,
      })),
      checksumCrc64Nvme: request.crc64nvme,
      ifMatchEtag: row.storedEtag ?? undefined,
    });
  } catch (error) {
    await failAndAbort(tx, row.id, s3, objectKey, uploadId);
    log.warn("transcript complete: multipart completion rejected", {
      computeTargetId: request.computeTargetId,
      externalSessionId: request.externalSessionId,
      fileKey: request.fileKey,
      error,
    });
    return Result.err(
      classifyUpstreamFailure(error) ?? TranscriptSyncErrorReason.StaleUpload
    );
  }
  return null;
}

async function verifyAndPersist(params: {
  tx: TransactionClient;
  s3: TranscriptS3Port;
  now: () => number;
  row: TranscriptSyncRow;
  request: TranscriptCompleteRequest;
  objectKey: string;
}): Promise<CompleteResult> {
  const { tx, s3, now, row, request, objectKey } = params;
  const head = await s3.headObject(objectKey);
  const checksumOk = head?.checksumCrc64Nvme === request.crc64nvme;
  if (!head || head.byteSize !== request.planEndOffset || !checksumOk) {
    await failAndAbort(
      tx,
      row.id,
      s3,
      objectKey,
      request.mode === "multipart" ? request.uploadId : undefined
    );
    return Result.err(TranscriptSyncErrorReason.StaleUpload);
  }

  const sessionDetailId =
    row.sessionDetailId ??
    (await resolveSessionDetailId(
      tx,
      request.computeTargetId,
      request.externalSessionId
    ));

  await tx.sessionTranscript.update({
    where: { id: row.id },
    data: {
      uploadStatus: TranscriptUploadStatus.Uploaded,
      storedEtag: head.etag ?? null,
      rawSha256: request.sha256,
      crc64nvme: request.crc64nvme,
      rawByteSize: BigInt(request.planEndOffset),
      syncedByteOffset: BigInt(request.planEndOffset),
      uploadedAt: new Date(now()),
      pendingUploadId: null,
      pendingUploadStartedAt: null,
      permanentFailureReason: null,
      sessionDetailId,
    },
    select: { id: true },
  });

  return Result.ok({
    status: "uploaded",
    syncedByteOffset: request.planEndOffset,
    storedEtag: head.etag ?? null,
    sessionDetailId,
  });
}

export const transcriptSyncService = {
  async planSync(
    input: PlanSyncInput,
    recordWrite?: RecordWriteInTransaction<TranscriptSyncPlanResponse>
  ): Promise<PlanResult> {
    const { request } = input;
    const deps = resolveDeps(input.deps);
    const { s3, now } = deps;

    const authz = await authorizeTranscriptRequest(input, deps);
    if ("error" in authz) {
      return Result.err(authz.error);
    }
    const { objectKey } = authz;

    const existing = await withDb((db) =>
      db.sessionTranscript.findUnique({
        where: identityWhere(request),
        select: TRANSCRIPT_SYNC_ROW_SELECT,
      })
    );
    if (existing && isUploadedMatch(existing, request.sha256)) {
      return noopResult(existing);
    }

    return runTranscriptTx(
      request,
      "transcript sync-plan failed",
      async (tx): Promise<PlanResult> => {
        const planned = await planUnderLock(tx, { input, s3, now, objectKey });
        if (planned.ok) {
          await recordWrite?.(tx, planned.value);
        }
        return planned;
      }
    );
  },

  async complete(
    input: CompleteInput,
    recordWrite?: RecordWriteInTransaction<TranscriptCompleteWrite>
  ): Promise<CompleteResult> {
    const { request } = input;
    const deps = resolveDeps(input.deps);
    const { s3, now } = deps;

    const authz = await authorizeTranscriptRequest(input, deps);
    if ("error" in authz) {
      return Result.err(authz.error);
    }
    const { objectKey } = authz;

    return runTranscriptTx(
      request,
      "transcript complete failed",
      async (tx): Promise<CompleteResult> => {
        await tx.$executeRaw(advisoryLockKeySql(lockKey(request)));

        const row = await tx.sessionTranscript.findUnique({
          where: identityWhere(request),
          select: TRANSCRIPT_SYNC_ROW_SELECT,
        });
        if (!row) {
          return Result.err(TranscriptSyncErrorReason.StaleUpload);
        }
        if (isUploadedMatch(row, request.sha256)) {
          await recordWrite?.(tx, { changed: false });
          return Result.ok({
            status: "uploaded",
            syncedByteOffset: Number(row.syncedByteOffset),
            storedEtag: row.storedEtag,
            sessionDetailId: row.sessionDetailId,
          });
        }

        const mismatch = multipartPlanMismatch(row, request);
        if (mismatch) {
          return mismatch;
        }
        await recordWrite?.(tx, { changed: true });

        if (request.mode === "multipart" && request.uploadId) {
          const failure = await completeMultipartStep({
            tx,
            s3,
            row,
            request,
            objectKey,
            uploadId: request.uploadId,
          });
          if (failure) {
            return failure;
          }
        }

        return verifyAndPersist({ tx, s3, now, row, request, objectKey });
      }
    );
  },

  async markPermanentlySkipped(
    input: SkipInput,
    recordWrite?: RecordWriteInTransaction<TranscriptSkipWrite>
  ): Promise<SkipResult> {
    const { request } = input;
    const deps = resolveDeps(input.deps);
    const { now } = deps;

    const authz = await authorizeTranscriptRequest(input, deps);
    if ("error" in authz) {
      return Result.err(authz.error);
    }
    const { objectKey } = authz;

    return runTranscriptTx(
      request,
      "transcript skip failed",
      async (tx): Promise<SkipResult> => {
        await tx.$executeRaw(advisoryLockKeySql(lockKey(request)));

        const existing = await tx.sessionTranscript.findUnique({
          where: identityWhere(request),
          select: TRANSCRIPT_SYNC_ROW_SELECT,
        });

        if (
          existing &&
          existing.uploadStatus === TranscriptUploadStatus.Uploaded
        ) {
          await recordWrite?.(tx, { skipped: false });
          return Result.ok(uploadedSkipResponse(existing, request.reason));
        }

        const sessionDetailId =
          existing?.sessionDetailId ??
          (await resolveSessionDetailId(
            tx,
            request.computeTargetId,
            request.externalSessionId
          ));
        const nowDate = new Date(now());
        const effectiveReason = resolveSkipReasonPrecedence(
          existing?.uploadStatus,
          existing?.permanentFailureReason,
          request.reason
        );

        await tx.sessionTranscript.upsert({
          where: identityWhere(request),
          create: {
            organizationId: input.organizationId,
            computeTargetId: request.computeTargetId,
            ...projectedIdentityColumns(request),
            sourceHarness: request.sourceHarness,
            objectStorageKey: objectKey,
            uploadStatus: TranscriptUploadStatus.Skipped,
            permanentFailureReason: request.reason,
            lastObservedAt: nowDate,
            sessionDetailId,
            pendingUploadId: null,
            pendingUploadStartedAt: null,
          },
          update: {
            uploadStatus: TranscriptUploadStatus.Skipped,
            permanentFailureReason: effectiveReason,
            lastObservedAt: nowDate,
            pendingUploadId: null,
            pendingUploadStartedAt: null,
            ...(sessionDetailId ? { sessionDetailId } : {}),
          },
          select: { id: true },
        });
        await recordWrite?.(tx, { skipped: true });

        return Result.ok({
          status: TranscriptUploadStatus.Skipped,
          permanentFailureReason: toKnownTranscriptSkipReason(effectiveReason),
          sessionDetailId,
        });
      }
    );
  },
};

function classifyUpstreamFailure(
  error: unknown
): TranscriptSyncErrorReason | null {
  if (isStorageNotConfiguredError(error)) {
    return TranscriptSyncErrorReason.UpstreamNotConfigured;
  }
  if (isUpstreamS3Rejection(error)) {
    return TranscriptSyncErrorReason.UpstreamUnavailable;
  }
  return null;
}

async function planUnderLock(
  tx: TransactionClient,
  params: {
    input: PlanSyncInput;
    s3: TranscriptS3Port;
    now: () => number;
    objectKey: string;
  }
): Promise<PlanResult> {
  const { input, s3, now, objectKey } = params;
  const { request } = input;
  await tx.$executeRaw(advisoryLockKeySql(lockKey(request)));

  const row = await tx.sessionTranscript.findUnique({
    where: identityWhere(request),
    select: TRANSCRIPT_SYNC_ROW_SELECT,
  });
  if (row && isUploadedMatch(row, request.sha256)) {
    return noopResult(row);
  }

  const ctx = await loadPlanContext(tx, request, row);

  if (row?.pendingUploadId) {
    const resumed = await attemptResume({
      tx,
      s3,
      now,
      request,
      row,
      pendingUploadId: row.pendingUploadId,
      objectKey,
      ctx,
    });
    if (resumed) {
      return resumed;
    }
  }

  return buildFreshPlan({
    tx,
    s3,
    now,
    organizationId: input.organizationId,
    request,
    objectKey,
    ctx,
  });
}

function multipartPlanMismatch(
  row: TranscriptSyncRow,
  request: TranscriptCompleteRequest
): CompleteResult | null {
  if (request.mode !== "multipart") {
    return null;
  }
  if (!request.uploadId) {
    return Result.err(TranscriptSyncErrorReason.InvalidRequest);
  }
  if (request.uploadId !== row.pendingUploadId) {
    return Result.err(TranscriptSyncErrorReason.StaleUpload);
  }
  return null;
}
