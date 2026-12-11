import { DataSyncLevel } from "../data-sync-level.ts";
import {
  Outcome,
  ATTRIBUTION_PROTOCOL_VERSION as protocolVersion,
} from "./constants.ts";
import {
  FileEncoding,
  FileSource,
  HistoryWork,
  LeaseAction,
  RecoveryStatus,
  ReportState,
} from "./recovery.ts";

const parent = {
  logicalFileId: "fixture-transcript",
  partId: "parent",
  sourceRevision: "fixture-local-1",
  source: FileSource.Local,
  encoding: FileEncoding.Gzip,
  reportState: ReportState.Complete,
  verifiedCoverage: [[0, 512]],
  coverageMappingId: "original",
};
const child = {
  logicalFileId: parent.logicalFileId,
  partId: "child",
  parentPartId: parent.partId,
  sourceRevision: "fixture-archive-2",
  source: FileSource.Archive,
  encoding: FileEncoding.Identity,
  reportState: ReportState.Complete,
  verifiedCoverage: [[0, 31]],
  coverageMappingId: "original",
};
const authority = {
  ownerId: "fixture-owner",
  organizationId: "fixture-org",
  consent: DataSyncLevel.Full,
};
const activeRecoveryLease = {
  protocolVersion,
  status: RecoveryStatus.Eligible,
  personId: authority.ownerId,
  organizationId: authority.organizationId,
  installationId: "fixture-installation",
  fence: 1,
  expiresAt: "2026-12-04T10:20:00Z",
};
const file = {
  logicalFileId: child.logicalFileId,
  partId: child.partId,
  sourceRevision: child.sourceRevision,
};
const grant = {
  protocolVersion,
  status: RecoveryStatus.Eligible,
  ...file,
  fence: activeRecoveryLease.fence,
  grantId: "fixture-grant",
  issuedAt: "2026-12-04T10:00:00Z",
  expiresAt: "2026-12-04T10:05:00Z",
  byteBudget: 31,
};

export const historyFixtures = {
  compatibleParts: [parent, child],
  incomparableOverlap: [
    parent,
    {
      ...parent,
      source: FileSource.Archive,
      sourceRevision: "new-object",
      coverageMappingId: "unverified",
    },
  ],
  inventory: {
    protocolVersion,
    installationId: activeRecoveryLease.installationId,
    reportState: ReportState.Complete,
    files: [parent],
    nextCursor: "fixture-next-page",
  },
  pagedArchive: {
    protocolVersion,
    installationId: activeRecoveryLease.installationId,
    reportState: ReportState.Complete,
    cursor: "fixture-next-page",
    files: [child],
  },
  unreported: {
    protocolVersion,
    installationId: "fixture-unseen",
    reportState: ReportState.Unreported,
    files: [],
  },
  partial: {
    protocolVersion,
    installationId: activeRecoveryLease.installationId,
    reportState: ReportState.Partial,
    files: [parent],
  },
  acquire: { protocolVersion, action: LeaseAction.Acquire },
  renew: {
    protocolVersion,
    action: LeaseAction.Renew,
    fence: activeRecoveryLease.fence,
  },
  lease: activeRecoveryLease,
  successor: {
    ...activeRecoveryLease,
    installationId: "fixture-successor",
    fence: 2,
    expiresAt: "2026-12-04T10:40:00Z",
  },
  expired: { protocolVersion, status: RecoveryStatus.Expired },
  replaced: { protocolVersion, status: RecoveryStatus.Replaced },
  stale: { protocolVersion, status: RecoveryStatus.Stale },
  admit: {
    protocolVersion,
    ...file,
    fence: activeRecoveryLease.fence,
    work: HistoryWork.Archive,
    requestedBytes: 31,
  },
  pending: { protocolVersion, status: RecoveryStatus.Pending },
  grant,
  download: {
    protocolVersion,
    status: RecoveryStatus.Eligible,
    ...file,
    fence: grant.fence,
    grantId: grant.grantId,
    url: "https://example.invalid/synthetic-download",
    expiresAt: grant.expiresAt,
  },
  denied: { protocolVersion, status: RecoveryStatus.Denied },
  unavailable: { protocolVersion, status: RecoveryStatus.Unavailable },
  stop: {
    protocolVersion,
    status: Outcome.HistoryDeferred,
    retryAfterSeconds: 60,
  },
  budget: { byteBudget: 0, fileBudget: 0, secondsPerUpload: 60 },
  authority,
} as const;
