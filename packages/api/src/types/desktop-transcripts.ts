import { z } from "zod";
import { storableSyncTimestampSchema } from "./sync-timestamp.ts";
import {
  TranscriptSkipReason,
  toKnownTranscriptSkipReason,
} from "./transcript-skip-reason-constants.ts";

export const TranscriptUploadStatus = {
  Pending: "pending",
  Uploading: "uploading",
  Uploaded: "uploaded",
  Failed: "failed",
  Skipped: "skipped",
} as const;
export type TranscriptUploadStatus =
  (typeof TranscriptUploadStatus)[keyof typeof TranscriptUploadStatus];

export const MATERIALIZED_TRANSCRIPT_HARNESSES = new Set<string>(["opencode"]);

export function isMaterializedTranscriptHarness(
  sourceHarness: string
): boolean {
  return MATERIALIZED_TRANSCRIPT_HARNESSES.has(sourceHarness);
}

export const TRANSCRIPT_UPLOAD_PART_BYTES = Math.ceil(5.1 * 1024 * 1024);

export const S3_MIN_MULTIPART_PART_BYTES = 5 * 1024 * 1024;

export const MAX_TRANSCRIPT_BYTES = TRANSCRIPT_UPLOAD_PART_BYTES * 10_000;

const SHA256_HEX = /^[a-f0-9]{64}$/i;
const PATH_SAFE_SEGMENT = /^[^/]+$/;

export const transcriptFileKeySchema = z
  .string()
  .min(1)
  .regex(
    /^(main|subagent:[^/]+)$/,
    "fileKey must be 'main' or 'subagent:{path-safe id}'"
  );

export const TRANSCRIPT_ACCESS_FILE_KEY_PARAM = "fileKey";

const transcriptFileIdentitySchema = z.object({
  computeTargetId: z.uuid(),
  externalSessionId: z
    .string()
    .min(1)
    .regex(PATH_SAFE_SEGMENT, "externalSessionId must be a path-safe segment"),
  fileKey: transcriptFileKeySchema,
});

export const transcriptSyncPlanRequestSchema =
  transcriptFileIdentitySchema.extend({
    sourceHarness: z.string().min(1),
    sourcePathHash: z.string().min(1),
    planEndOffset: z.number().int().nonnegative().max(MAX_TRANSCRIPT_BYTES),
    sha256: z
      .string()
      .regex(SHA256_HEX, "sha256 must be 64 lowercase hex chars"),
    crc64nvme: z.string().min(1),
    sourceMtime: storableSyncTimestampSchema,
    prefixSha256: z.string().regex(SHA256_HEX).optional(),
  });
export type TranscriptSyncPlanRequest = z.infer<
  typeof transcriptSyncPlanRequestSchema
>;

export const transcriptUploadPartSchema = z.object({
  partNumber: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
  byteLength: z.number().int().positive(),
  url: z.string().min(1),
});
export type TranscriptUploadPart = z.infer<typeof transcriptUploadPartSchema>;

export const transcriptSyncPlanResponseSchema = z.union([
  z.object({
    mode: z.literal("noop"),
    syncedByteOffset: z.number().int().nonnegative(),
    storedEtag: z.string().nullable(),
  }),
  z.object({
    mode: z.literal("fullPut"),
    url: z.string().min(1),
    planEndOffset: z.number().int().nonnegative(),
    syncedByteOffset: z.number().int().nonnegative(),
    storedEtag: z.string().nullable(),
  }),
  z.object({
    mode: z.literal("multipart"),
    uploadId: z.string().min(1),
    copiedPartEtag: z.string().optional(),
    parts: z.array(transcriptUploadPartSchema),
    planEndOffset: z.number().int().nonnegative(),
    syncedByteOffset: z.number().int().nonnegative(),
    storedEtag: z.string().nullable(),
  }),
]);
export type TranscriptSyncPlanResponse = z.infer<
  typeof transcriptSyncPlanResponseSchema
>;

export const transcriptCompleteRequestSchema = transcriptFileIdentitySchema
  .extend({
    mode: z.enum(["fullPut", "multipart"]),
    uploadId: z.string().min(1).optional(),
    planEndOffset: z.number().int().nonnegative().max(MAX_TRANSCRIPT_BYTES),
    sha256: z
      .string()
      .regex(SHA256_HEX, "sha256 must be 64 lowercase hex chars"),
    crc64nvme: z.string().min(1),
  })
  .refine((value) => value.mode === "fullPut" || Boolean(value.uploadId), {
    message: "uploadId is required for multipart completion",
    path: ["uploadId"],
  });
export type TranscriptCompleteRequest = z.infer<
  typeof transcriptCompleteRequestSchema
>;

export const transcriptCompleteResponseSchema = z.object({
  status: z.enum(TranscriptUploadStatus),
  syncedByteOffset: z.number().int().nonnegative(),
  storedEtag: z.string().nullable(),
  sessionDetailId: z.string().nullable(),
});
export type TranscriptCompleteResponse = z.infer<
  typeof transcriptCompleteResponseSchema
>;

export const transcriptSkipRequestSchema = transcriptFileIdentitySchema
  .extend({
    sourceHarness: z.string().min(1),
    reason: z.enum(TranscriptSkipReason),
  })
  .refine(
    (value) =>
      value.reason !== TranscriptSkipReason.MaterializedSourceUnavailable ||
      isMaterializedTranscriptHarness(value.sourceHarness),
    {
      path: ["reason"],
      error:
        "materialized_source_unavailable is only valid for a batch-materialized sourceHarness",
    }
  );
export type TranscriptSkipRequest = z.infer<typeof transcriptSkipRequestSchema>;

export const transcriptSkipResponseSchema = z.object({
  status: z.enum(TranscriptUploadStatus),
  permanentFailureReason: z
    .string()
    .nullish()
    .transform(toKnownTranscriptSkipReason),
  sessionDetailId: z.string().nullable(),
  // ISS-14763: on an `uploaded` answer, the offset the verified archive ends at,
  // so the desktop can tell an archive that holds the whole file from one that
  // stops short of it. Optional and omitted when unknown: an older server never
  // sends it, and the desktop then keeps its own evidence rule.
  syncedByteOffset: z.number().int().nonnegative().optional(),
  // ISS-14763: on an `uploaded` answer, the sha256 of the verified archive (the
  // window [0, syncedByteOffset) the desktop sent on complete), so the desktop
  // can tell an archive of this exact content from one of other content.
  // Optional and omitted when unknown, with the same skew rules as the offset.
  // Not pattern-checked: a value this build cannot read must not turn an
  // acknowledged skip into a rejected response; it compares as other content.
  rawSha256: z.string().optional(),
});
export type TranscriptSkipResponse = z.infer<
  typeof transcriptSkipResponseSchema
>;

export const TranscriptAvailability = {
  Available: "available",
  Stale: "stale",
  UploadPending: "uploadPending",
  UploadFailed: "uploadFailed",
  PermanentlyUnavailable: "permanentlyUnavailable",
  Missing: "missing",
} as const;
export type TranscriptAvailability =
  (typeof TranscriptAvailability)[keyof typeof TranscriptAvailability];

export const TRANSCRIPT_DOWNLOAD_URL_TTL_SECONDS = 5 * 60;

export const transcriptFileDescriptorSchema = z.object({
  fileKey: transcriptFileKeySchema,
  availability: z.enum(TranscriptAvailability),
  url: z.string().nullable(),
  byteSize: z.number().int().nonnegative().nullable(),
  rawSha256: z.string().nullable(),
  uploadedAt: z.string().nullable(),
  lastObservedAt: z.string().nullable(),
  permanentFailureReason: z
    .string()
    .nullish()
    .transform(toKnownTranscriptSkipReason),
});
export type TranscriptFileDescriptor = z.infer<
  typeof transcriptFileDescriptorSchema
>;

export const transcriptAccessResponseSchema = z.object({
  sessionId: z.string(),
  files: z.array(transcriptFileDescriptorSchema),
});
export type TranscriptAccessResponse = z.infer<
  typeof transcriptAccessResponseSchema
>;

export const transcriptAvailabilitySummarySchema = z.object({
  fileKey: transcriptFileKeySchema,
  availability: z.enum(TranscriptAvailability),
  uploadedAt: z.string().nullable(),
  permanentFailureReason: z
    .string()
    .nullish()
    .transform(toKnownTranscriptSkipReason),
});
export type TranscriptAvailabilitySummary = z.infer<
  typeof transcriptAvailabilitySummarySchema
>;

/**
 * Canonical result of a user-initiated force-archive of ONE oversized transcript
 * (FEA-3489 / PRD-536) — the SINGLE source of truth for the shape, imported by
 * every side of the bridge so the desktop wire type and the shared-UI transport
 * cannot drift: the desktop IPC contract
 * (`apps/desktop/src/shared/transcript-read-contract.ts` re-exports it), the
 * desktop main process (`transcript-sync-service.ts`,
 * `transcript-force-archive-ipc.ts`), and the shared renderer transport/panel
 * (`@repo/app`) all reference this type.
 *
 * Discriminated so the renderer can render an honest state:
 *  - `uploaded`: the forced upload settled; the cloud disposition flips to
 *    available once caught up. `caughtUp: false` means more chunks remain and the
 *    durable resume lane (which bypasses the whole-file size cap for a
 *    partially-synced row — `syncedByteOffset > 0`) continues them, so the file
 *    is NOT stranded.
 *  - `noop`: the server already held the bytes; nothing to upload.
 *  - `notFound`: no eligible row to force (already synced, never tracked, or
 *    outside the force-archive scope).
 *  - `unavailable`: the sync lane is off / offline / consent not granted —
 *    retryable once the lane is available.
 *  - `failed`: a RETRYABLE upload failure; `reason` carries a human-readable
 *    message. Distinct from `permanent`. ISS-14763: a forced attempt that stops
 *    on a redacted JSONL line over the per-line wire limit is `failed`.
 *  - `permanent`: a NON-retryable terminal outcome the size-cap bypass cannot fix
 *    (the automatic lane's terminal skip for a line over the per-line wire
 *    limit, or the local source is gone). The renderer renders terminal copy
 *    WITHOUT a retry invitation. (FEA-3489 review: terminal skips must not be
 *    surfaced as retryable `failed`.)
 */
export type TranscriptForceArchiveResult =
  | { kind: "uploaded"; caughtUp: boolean }
  | { kind: "noop" }
  | { kind: "notFound" }
  | { kind: "unavailable" }
  | { kind: "failed"; reason: string }
  | { kind: "permanent"; reason: string };

export const TranscriptForbiddenCode = {
  NotOwned: "transcript_target_not_owned",
  PolicyDisabled: "transcript_policy_disabled",
} as const;
export type TranscriptForbiddenCode =
  (typeof TranscriptForbiddenCode)[keyof typeof TranscriptForbiddenCode];

const TRANSCRIPT_FORBIDDEN_CODES: ReadonlySet<string> = new Set(
  Object.values(TranscriptForbiddenCode)
);

export function asTranscriptForbiddenCode(
  value: string | null | undefined
): TranscriptForbiddenCode | undefined {
  return value && TRANSCRIPT_FORBIDDEN_CODES.has(value)
    ? (value as TranscriptForbiddenCode)
    : undefined;
}
