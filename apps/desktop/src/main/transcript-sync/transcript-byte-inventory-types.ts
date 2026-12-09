import type { TranscriptSourceHarness } from "./transcript-sync-types.js";

export const TranscriptByteLane = {
  Parse: "parse",
  Upload: "upload",
} as const;
export type TranscriptByteLane =
  (typeof TranscriptByteLane)[keyof typeof TranscriptByteLane];

export const TranscriptInventoryCompleteness = {
  Complete: "complete",
  Partial: "partial",
  Unavailable: "unavailable",
} as const;
export type TranscriptInventoryCompleteness =
  (typeof TranscriptInventoryCompleteness)[keyof typeof TranscriptInventoryCompleteness];

export const TranscriptExclusionReason = {
  Unreadable: "unreadable",
  Symlink: "symlink",
  NotRegularFile: "not-regular-file",
  Unstable: "unstable",
  Empty: "empty",
  ImplausibleSize: "implausible-size",
} as const;
export type TranscriptExclusionReason =
  (typeof TranscriptExclusionReason)[keyof typeof TranscriptExclusionReason];

export const TRANSCRIPT_EXCLUSION_REASONS: readonly TranscriptExclusionReason[] =
  Object.values(TranscriptExclusionReason);

export const TranscriptImpairmentReason = {
  RootBlocked: "root-blocked",
  RootUnknown: "root-unknown",
  OpencodeUnmaterialized: "opencode-unmaterialized",
  InputCapTruncated: "input-cap-truncated",
  FileUnreadable: "file-unreadable",
  FileUnstable: "file-unstable",
  FileSizeImplausible: "file-size-implausible",
  RawStoreIndirect: "raw-store-indirect",
  TotalExceedsPrecision: "total-exceeds-precision",
  SubtreeUnreadable: "subtree-unreadable",
  SubtreeDepthTruncated: "subtree-depth-truncated",
  CodexLinkageTruncated: "codex-linkage-truncated",
} as const;
export type TranscriptImpairmentReason =
  (typeof TranscriptImpairmentReason)[keyof typeof TranscriptImpairmentReason];

export type TranscriptInventoryImpairment = {
  reason: TranscriptImpairmentReason;
  harness: TranscriptSourceHarness;
  path?: string;
  count?: number;
  lane?: TranscriptByteLane;
};

export function impairmentAffectsLane(
  impairment: TranscriptInventoryImpairment,
  lane: TranscriptByteLane
): boolean {
  return impairment.lane === undefined || impairment.lane === lane;
}

export const TranscriptHarnessOutcome = {
  Measured: "measured",
  Absent: "absent",
  Disabled: "disabled",
  Impaired: "impaired",
} as const;
export type TranscriptHarnessOutcome =
  (typeof TranscriptHarnessOutcome)[keyof typeof TranscriptHarnessOutcome];

export type TranscriptHarnessEvidence = {
  harness: TranscriptSourceHarness;
  outcome: TranscriptHarnessOutcome;
};

export type ExclusionTally = { files: number; bytes: number };

export type TranscriptHarnessSessionCount = {
  harness: TranscriptSourceHarness;
  sessionCount: number;
};

export type TranscriptEligibleFile = {
  externalSessionId: string;
  fileKey: string;
  bytes: number;
};

export type TranscriptByteInventory = {
  inventoryRevision: number;
  parseCompleteness: TranscriptInventoryCompleteness;
  uploadCompleteness: TranscriptInventoryCompleteness;
  evidence: readonly TranscriptHarnessEvidence[];
  impairments: readonly TranscriptInventoryImpairment[];
  enumeratedHarnesses: readonly TranscriptSourceHarness[];

  discoveredBytes: number;
  eligibleParseBytes: number;
  excludedBytes: number;
  exclusionsByReason: Readonly<
    Record<TranscriptExclusionReason, ExclusionTally>
  >;

  physicalBytes: number;
  attributableRawBytes: number;
  eligibleFiles: readonly TranscriptEligibleFile[];
  sessionsByHarness: readonly TranscriptHarnessSessionCount[];
  uploadExclusionsByReason: Readonly<
    Record<TranscriptExclusionReason, ExclusionTally>
  >;
};
