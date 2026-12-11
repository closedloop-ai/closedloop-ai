import { z } from "zod";
import { DataSyncLevel } from "../data-sync-level.ts";
import { ATTRIBUTION_HISTORY_PATH, Outcome } from "./constants.ts";
import {
  attributionCount,
  attributionId,
  positiveCount,
  protocolVersion,
  utcInstant,
} from "./primitives.ts";
import { missingRange } from "./transport.ts";

export const HISTORY_REHEARSAL = {
  leaseSeconds: 1200,
  renewalSeconds: 300,
  maxInventoryPage: 200,
  outstandingFiles: 1,
  urlSeconds: 300,
  secondsPerUpload: 60,
  burstUploads: 1,
  maxJitterSeconds: 300,
} as const;

export const historyEndpoints = {
  inventory: `${ATTRIBUTION_HISTORY_PATH}/inventory`,
  lease: `${ATTRIBUTION_HISTORY_PATH}/lease`,
  admission: `${ATTRIBUTION_HISTORY_PATH}/admission`,
} as const;
export const ReportState = {
  Unreported: "unreported",
  Partial: "partial",
  Complete: "complete",
} as const;
export const FileSource = {
  Local: "localOriginal",
  Archive: "archive",
} as const;
export const FileEncoding = { Identity: "identity", Gzip: "gzip" } as const;
export const RecoveryStatus = {
  Eligible: "eligible",
  Expired: "expired",
  Replaced: "replaced",
  Stale: "stale",
  Denied: "denied",
  Unavailable: "unavailable",
  Pending: "pending",
} as const;
const fileKey = {
  logicalFileId: attributionId,
  partId: attributionId,
  sourceRevision: attributionId,
};
export const recoveryFile = z.strictObject({
  ...fileKey,
  parentPartId: attributionId.optional(),
  source: z.enum(FileSource),
  encoding: z.enum(FileEncoding),
  verifiedCoverage: z.array(missingRange),
  coverageMappingId: attributionId.optional(),
  reportState: z.enum([ReportState.Partial, ReportState.Complete]),
});
export const historyInventoryRequestV1 = z.strictObject({
  protocolVersion,
  reportState: z.enum(ReportState),
  cursor: attributionId.optional(),
  files: z.array(recoveryFile).max(HISTORY_REHEARSAL.maxInventoryPage),
});
export const historyInventoryV1 = historyInventoryRequestV1.extend({
  installationId: attributionId,
  nextCursor: attributionId.optional(),
});
export type HistoryInventoryV1 = z.infer<typeof historyInventoryV1>;

export const LeaseAction = {
  Acquire: "acquire",
  Renew: "renew",
  Release: "release",
} as const;
export const historyLeaseRequestV1 = z.discriminatedUnion("action", [
  z.strictObject({ protocolVersion, action: z.literal(LeaseAction.Acquire) }),
  z.strictObject({
    protocolVersion,
    action: z.enum([LeaseAction.Renew, LeaseAction.Release]),
    fence: positiveCount,
  }),
]);
export const historyLeaseV1 = z.discriminatedUnion("status", [
  z.strictObject({
    protocolVersion,
    status: z.literal(RecoveryStatus.Eligible),
    organizationId: attributionId,
    personId: attributionId,
    installationId: attributionId,
    fence: positiveCount,
    expiresAt: utcInstant,
  }),
  z.strictObject({
    protocolVersion,
    status: z.enum([
      RecoveryStatus.Expired,
      RecoveryStatus.Replaced,
      RecoveryStatus.Stale,
      RecoveryStatus.Denied,
    ]),
  }),
]);
export type HistoryLeaseV1 = z.infer<typeof historyLeaseV1>;

export const HistoryWork = {
  LocalReplay: "localReplay",
  CompressedBacklog: "compressedBacklog",
  Archive: "archive",
} as const;
export const historyAdmissionRequestV1 = z.strictObject({
  protocolVersion,
  fence: positiveCount,
  ...fileKey,
  work: z.enum(HistoryWork),
  requestedBytes: positiveCount,
});
export const historyAdmissionV1 = z.discriminatedUnion("status", [
  z.strictObject({
    protocolVersion,
    status: z.literal(RecoveryStatus.Eligible),
    ...fileKey,
    grantId: attributionId,
    fence: positiveCount,
    issuedAt: utcInstant,
    expiresAt: utcInstant,
    byteBudget: positiveCount,
  }),
  z.strictObject({
    protocolVersion,
    status: z.literal(Outcome.HistoryDeferred),
    retryAfterSeconds: attributionCount,
  }),
  z.strictObject({
    protocolVersion,
    status: z.enum([
      RecoveryStatus.Stale,
      RecoveryStatus.Pending,
      RecoveryStatus.Denied,
      RecoveryStatus.Unavailable,
    ]),
  }),
]);
export type HistoryAdmissionV1 = z.infer<typeof historyAdmissionV1>;

export const historyDownloadV1 = z.discriminatedUnion("status", [
  z.strictObject({
    protocolVersion,
    status: z.literal(RecoveryStatus.Eligible),
    ...fileKey,
    grantId: attributionId,
    fence: positiveCount,
    url: z.url(),
    expiresAt: utcInstant,
  }),
  z.strictObject({
    protocolVersion,
    status: z.enum([
      RecoveryStatus.Stale,
      RecoveryStatus.Denied,
      RecoveryStatus.Unavailable,
      RecoveryStatus.Pending,
    ]),
  }),
]);
export const historyBudgetV1 = z.strictObject({
  byteBudget: attributionCount,
  fileBudget: attributionCount,
  secondsPerUpload: positiveCount,
});

type ArchiveContents =
  | typeof DataSyncLevel.Metadata
  | typeof DataSyncLevel.Redacted
  | typeof DataSyncLevel.Full;
type Authority = {
  ownerId: string;
  organizationId: string;
  consent?: DataSyncLevel;
};

export function canRecoverArchive(input: {
  source: Authority;
  destination: Authority;
  contents: ArchiveContents;
  available: boolean;
}): boolean {
  const { source, destination, contents, available } = input;
  return (
    available &&
    source.ownerId === destination.ownerId &&
    source.organizationId === destination.organizationId &&
    permitsContents(source.consent, contents) &&
    permitsContents(destination.consent, contents)
  );
}

function permitsContents(
  consent: DataSyncLevel | undefined,
  contents: ArchiveContents
): boolean {
  switch (consent) {
    case DataSyncLevel.Full:
      return true;
    case DataSyncLevel.Redacted:
      return contents !== DataSyncLevel.Full;
    case DataSyncLevel.Metadata:
      return contents === DataSyncLevel.Metadata;
    default:
      return false;
  }
}
