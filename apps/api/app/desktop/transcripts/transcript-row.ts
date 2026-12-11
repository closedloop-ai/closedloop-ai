import {
  type TranscriptSkipResponse,
  type TranscriptSyncPlanRequest,
  type TranscriptSyncPlanResponse,
  TranscriptUploadStatus,
} from "@repo/api/src/types/desktop-transcripts";
import { Result } from "@repo/api/src/types/result";
import type { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import type { TransactionClient } from "@repo/database";
import { projectedIdentityColumns } from "./transcript-index-keys";
import { identityWhere } from "./transcript-request-context";
import type { TranscriptS3Port } from "./transcript-s3-port";
import type { TranscriptSyncErrorReason } from "./transcript-sync-error-reason";

export type TranscriptSyncRow = {
  id: string;
  uploadStatus: string;
  permanentFailureReason: string | null;
  rawSha256: string | null;
  storedEtag: string | null;
  syncedByteOffset: bigint;
  sessionDetailId: string | null;
  pendingUploadId: string | null;
  pendingUploadStartedAt: Date | null;
};

export const TRANSCRIPT_SYNC_ROW_SELECT = {
  id: true,
  uploadStatus: true,
  permanentFailureReason: true,
  rawSha256: true,
  storedEtag: true,
  syncedByteOffset: true,
  sessionDetailId: true,
  pendingUploadId: true,
  pendingUploadStartedAt: true,
} as const satisfies Record<keyof TranscriptSyncRow, true>;

export type TranscriptPlanRowData = {
  organizationId: string;
  sourceHarness: string;
  objectStorageKey: string;
  uploadStatus: TranscriptUploadStatus;
  sourcePathHash: string;
  sourceMtime: Date | null;
  lastObservedAt: Date;
  sessionDetailId: string | null;
  pendingUploadId: string | null;
  pendingUploadStartedAt: Date | null;
};

export function isUploadedMatch(
  row: TranscriptSyncRow,
  sha256: string
): boolean {
  return (
    row.uploadStatus === TranscriptUploadStatus.Uploaded &&
    row.rawSha256 === sha256
  );
}

export function noopResult(
  row: TranscriptSyncRow
): Result<TranscriptSyncPlanResponse, TranscriptSyncErrorReason> {
  return Result.ok({
    mode: "noop",
    syncedByteOffset: Number(row.syncedByteOffset),
    storedEtag: row.storedEtag,
  });
}

export function upsertPlanRow(
  tx: TransactionClient,
  request: TranscriptSyncPlanRequest,
  data: TranscriptPlanRowData
): Promise<unknown> {
  return tx.sessionTranscript.upsert({
    where: identityWhere(request),
    create: {
      organizationId: data.organizationId,
      computeTargetId: request.computeTargetId,
      ...projectedIdentityColumns(request),
      sourceHarness: data.sourceHarness,
      objectStorageKey: data.objectStorageKey,
      uploadStatus: data.uploadStatus,
      sourcePathHash: data.sourcePathHash,
      sourceMtime: data.sourceMtime,
      lastObservedAt: data.lastObservedAt,
      sessionDetailId: data.sessionDetailId,
      pendingUploadId: data.pendingUploadId,
      pendingUploadStartedAt: data.pendingUploadStartedAt,
    },
    update: {
      sourceHarness: data.sourceHarness,
      objectStorageKey: data.objectStorageKey,
      uploadStatus: data.uploadStatus,
      sourcePathHash: data.sourcePathHash,
      ...(data.sourceMtime === null ? {} : { sourceMtime: data.sourceMtime }),
      lastObservedAt: data.lastObservedAt,
      pendingUploadId: data.pendingUploadId,
      pendingUploadStartedAt: data.pendingUploadStartedAt,
      permanentFailureReason: null,
      ...(data.sessionDetailId
        ? { sessionDetailId: data.sessionDetailId }
        : {}),
    },
    select: { id: true },
  });
}

export function markFailed(
  tx: TransactionClient,
  id: string
): Promise<unknown> {
  return tx.sessionTranscript.update({
    where: { id },
    data: {
      uploadStatus: TranscriptUploadStatus.Failed,
      pendingUploadId: null,
      pendingUploadStartedAt: null,
    },
    select: { id: true },
  });
}

export async function failAndAbort(
  tx: TransactionClient,
  id: string,
  s3: TranscriptS3Port,
  objectKey: string,
  uploadId: string | undefined
): Promise<void> {
  await markFailed(tx, id);
  if (uploadId) {
    await s3
      .abortMultipartUpload({ key: objectKey, uploadId })
      .catch(() => undefined);
  }
}

/**
 * The skip's answer over a verified archive, which a late skip never masks.
 * ISS-14763: it names where that archive ends and, when the row recorded it,
 * which content it holds, so the desktop can tell it from a prefix of its file.
 */
export function uploadedSkipResponse(
  row: TranscriptSyncRow,
  reason: TranscriptSkipReason
): TranscriptSkipResponse {
  return {
    status: TranscriptUploadStatus.Uploaded,
    permanentFailureReason: reason,
    sessionDetailId: row.sessionDetailId,
    syncedByteOffset: Number(row.syncedByteOffset),
    ...(row.rawSha256 === null ? {} : { rawSha256: row.rawSha256 }),
  };
}
