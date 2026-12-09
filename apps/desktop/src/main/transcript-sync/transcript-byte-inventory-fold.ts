import {
  type ExclusionTally,
  TRANSCRIPT_EXCLUSION_REASONS,
  TranscriptByteLane,
  type TranscriptEligibleFile,
  TranscriptExclusionReason,
  type TranscriptHarnessSessionCount,
  TranscriptImpairmentReason,
  type TranscriptInventoryImpairment,
} from "./transcript-byte-inventory-types.js";
import {
  type TranscriptFileRef,
  TranscriptSourceHarness,
  transcriptQueueKey,
} from "./transcript-sync-types.js";

export type TranscriptEntryStat = {
  size: number;
  mtimeMs: number;
  isSymbolicLink: boolean;
  isFile: boolean;
  dev: number;
  ino: number;
};

export type TranscriptInventoryDeps = {
  lstatEntry: (sourcePath: string) => TranscriptEntryStat | undefined;
  nextRevision: () => number;
};

export type TranscriptRawStoreFile = {
  harness: TranscriptSourceHarness;
  sourcePath: string;
};

function emptyExclusionTallies(): Record<
  TranscriptExclusionReason,
  ExclusionTally
> {
  const tallies = Object.create(null) as Record<
    TranscriptExclusionReason,
    ExclusionTally
  >;
  for (const reason of TRANSCRIPT_EXCLUSION_REASONS) {
    tallies[reason] = { files: 0, bytes: 0 };
  }
  return tallies;
}

function classifyEntry(
  stat: TranscriptEntryStat,
  scanStart: number
): TranscriptExclusionReason | undefined {
  if (stat.isSymbolicLink) {
    return TranscriptExclusionReason.Symlink;
  }
  if (!stat.isFile) {
    return TranscriptExclusionReason.NotRegularFile;
  }
  if (stat.mtimeMs >= scanStart) {
    return TranscriptExclusionReason.Unstable;
  }
  if (stat.size === 0) {
    return TranscriptExclusionReason.Empty;
  }
  return undefined;
}

export function isMeasurableByteSize(size: number): boolean {
  return Number.isSafeInteger(size) && size >= 0;
}

type LaneMembership = { parse: boolean; upload: boolean };

type MeasuredEntry = {
  sourcePath: string;
  harness: TranscriptSourceHarness;
  lanes: LaneMembership;
  lane?: TranscriptByteLane;
  archive?: { externalSessionId: string; fileKey: string };
};

export function measuredEntries(
  refs: readonly TranscriptFileRef[],
  rawStores: readonly TranscriptRawStoreFile[]
): MeasuredEntry[] {
  const fromRefs = refs.map((ref): MeasuredEntry => {
    const uploadOnly = ref.sourceHarness === TranscriptSourceHarness.OpenCode;
    return {
      sourcePath: ref.sourcePath,
      harness: ref.sourceHarness,
      lanes: { parse: !uploadOnly, upload: true },
      ...(uploadOnly ? { lane: TranscriptByteLane.Upload } : {}),
      archive: {
        externalSessionId: ref.externalSessionId,
        fileKey: ref.fileKey,
      },
    };
  });
  const fromStores = rawStores.map(
    (store): MeasuredEntry => ({
      sourcePath: store.sourcePath,
      harness: store.harness,
      lanes: { parse: true, upload: false },
      lane: TranscriptByteLane.Parse,
    })
  );
  return [...fromRefs, ...fromStores];
}

type MeasuredTotals = {
  discoveredBytes: number;
  eligibleParseBytes: number;
  excludedBytes: number;
  exclusionsByReason: Record<TranscriptExclusionReason, ExclusionTally>;
  physicalBytes: number;
  attributableRawBytes: number;
  eligibleFiles: TranscriptEligibleFile[];
  uploadExclusionsByReason: Record<TranscriptExclusionReason, ExclusionTally>;
  fileImpairments: TranscriptInventoryImpairment[];
  precisionLostAt: Partial<Record<TranscriptByteLane, TranscriptSourceHarness>>;
};

export function createInventoryAccumulator() {
  const exclusionsByReason = emptyExclusionTallies();
  const uploadExclusionsByReason = emptyExclusionTallies();
  const totals = { discovered: 0, eligible: 0, excluded: 0, upload: 0 };
  const precisionLostAt: Partial<
    Record<TranscriptByteLane, TranscriptSourceHarness>
  > = {};
  const creditBytes = (
    bytes: number,
    harness: TranscriptSourceHarness,
    reason?: TranscriptExclusionReason
  ) => {
    if (!Number.isSafeInteger(totals.discovered + bytes)) {
      precisionLostAt[TranscriptByteLane.Parse] ??= harness;
      return;
    }
    totals.discovered += bytes;
    if (reason) {
      totals.excluded += bytes;
      const tally = exclusionsByReason[reason];
      tally.files += 1;
      tally.bytes += bytes;
      return;
    }
    totals.eligible += bytes;
  };

  const seenInodes = new Set<string>();
  const eligibleByArchiveKey = new Map<string, TranscriptEligibleFile>();
  const fileImpairments = createFileImpairmentTally();
  let physicalBytes = 0;

  const creditPhysical = (stat: TranscriptEntryStat) => {
    const inodeKey = `${stat.dev}:${stat.ino}`;
    if (!seenInodes.has(inodeKey)) {
      seenInodes.add(inodeKey);
      physicalBytes += stat.size;
    }
  };

  const creditUploadRow = (entry: MeasuredEntry, stat: TranscriptEntryStat) => {
    if (!entry.archive) {
      return;
    }
    const rowKey = transcriptQueueKey(
      entry.archive.externalSessionId,
      entry.archive.fileKey
    );
    if (eligibleByArchiveKey.has(rowKey)) {
      return;
    }
    if (!Number.isSafeInteger(totals.upload + stat.size)) {
      precisionLostAt[TranscriptByteLane.Upload] ??= entry.harness;
      return;
    }
    totals.upload += stat.size;
    eligibleByArchiveKey.set(rowKey, {
      externalSessionId: entry.archive.externalSessionId,
      fileKey: entry.archive.fileKey,
      bytes: stat.size,
    });
  };

  return {
    absorb(entry: MeasuredEntry, verdict: EntryVerdict) {
      if (verdict.impairment) {
        fileImpairments.tally(verdict.impairment, entry.harness, entry.lane);
      }
      if (!entry.archive && isIndirectExclusion(verdict.exclusion)) {
        fileImpairments.tally(
          TranscriptImpairmentReason.RawStoreIndirect,
          entry.harness,
          entry.lane
        );
      }
      if (entry.lanes.parse) {
        creditBytes(verdict.bytes, entry.harness, verdict.exclusion);
      }
      if (entry.lanes.upload && verdict.exclusion) {
        const tally = uploadExclusionsByReason[verdict.exclusion];
        tally.files += 1;
        tally.bytes += verdict.bytes;
      }
      if (verdict.exclusion || !verdict.stat) {
        return;
      }
      creditPhysical(verdict.stat);
      if (entry.lanes.upload) {
        creditUploadRow(entry, verdict.stat);
      }
    },
    result(): MeasuredTotals {
      return {
        discoveredBytes: totals.discovered,
        eligibleParseBytes: totals.eligible,
        excludedBytes: totals.excluded,
        exclusionsByReason,
        physicalBytes,
        attributableRawBytes: totals.upload,
        eligibleFiles: [...eligibleByArchiveKey.values()],
        uploadExclusionsByReason,
        fileImpairments: fileImpairments.list(),
        precisionLostAt,
      };
    },
  };
}

type EntryVerdict = {
  bytes: number;
  exclusion?: TranscriptExclusionReason;
  impairment?: FileImpairmentReason;
  stat?: TranscriptEntryStat;
};

type FileImpairmentReason =
  | typeof TranscriptImpairmentReason.FileUnreadable
  | typeof TranscriptImpairmentReason.FileUnstable
  | typeof TranscriptImpairmentReason.FileSizeImplausible
  | typeof TranscriptImpairmentReason.RawStoreIndirect;

const FILE_IMPAIRMENT_REASONS: readonly FileImpairmentReason[] = [
  TranscriptImpairmentReason.FileUnreadable,
  TranscriptImpairmentReason.FileUnstable,
  TranscriptImpairmentReason.FileSizeImplausible,
  TranscriptImpairmentReason.RawStoreIndirect,
];

function isIndirectExclusion(
  exclusion: TranscriptExclusionReason | undefined
): boolean {
  return (
    exclusion === TranscriptExclusionReason.Symlink ||
    exclusion === TranscriptExclusionReason.NotRegularFile
  );
}

export function classifyEntryPath(
  sourcePath: string,
  deps: TranscriptInventoryDeps,
  scanStart: number
): EntryVerdict {
  const stat = deps.lstatEntry(sourcePath);
  if (!stat) {
    return {
      bytes: 0,
      exclusion: TranscriptExclusionReason.Unreadable,
      impairment: TranscriptImpairmentReason.FileUnreadable,
    };
  }
  if (!isMeasurableByteSize(stat.size)) {
    return {
      bytes: 0,
      exclusion: TranscriptExclusionReason.ImplausibleSize,
      impairment: TranscriptImpairmentReason.FileSizeImplausible,
      stat,
    };
  }
  const exclusion = classifyEntry(stat, scanStart);
  if (exclusion === TranscriptExclusionReason.Unstable) {
    return {
      bytes: stat.size,
      exclusion,
      impairment: TranscriptImpairmentReason.FileUnstable,
      stat,
    };
  }
  return exclusion
    ? { bytes: stat.size, exclusion, stat }
    : { bytes: stat.size, stat };
}

function createFileImpairmentTally() {
  const counts = new Map<
    string,
    {
      reason: FileImpairmentReason;
      harness: TranscriptSourceHarness;
      lane?: TranscriptByteLane;
      count: number;
    }
  >();
  return {
    tally(
      reason: FileImpairmentReason,
      harness: TranscriptSourceHarness,
      lane: TranscriptByteLane | undefined
    ) {
      const key = `${reason}|${harness}|${lane ?? ""}`;
      const existing = counts.get(key);
      if (existing) {
        existing.count += 1;
        return;
      }
      counts.set(key, { reason, harness, count: 1, ...(lane ? { lane } : {}) });
    },
    list(): TranscriptInventoryImpairment[] {
      const out: TranscriptInventoryImpairment[] = [];
      for (const reason of FILE_IMPAIRMENT_REASONS) {
        for (const entry of counts.values()) {
          if (entry.reason !== reason) {
            continue;
          }
          out.push({
            reason: entry.reason,
            harness: entry.harness,
            count: entry.count,
            ...(entry.lane ? { lane: entry.lane } : {}),
          });
        }
      }
      return out;
    },
  };
}

const SESSION_ENUMERATION_IS_FAITHFUL: Record<
  TranscriptSourceHarness,
  boolean
> = {
  claude: true,
  codex: true,
  opencode: false,
};

export function countDiscoveredSessions(
  refs: readonly TranscriptFileRef[]
): TranscriptHarnessSessionCount[] {
  const byHarness = new Map<TranscriptSourceHarness, Set<string>>();
  for (const ref of refs) {
    if (!SESSION_ENUMERATION_IS_FAITHFUL[ref.sourceHarness]) {
      continue;
    }
    const sessions = byHarness.get(ref.sourceHarness) ?? new Set<string>();
    sessions.add(ref.externalSessionId);
    byHarness.set(ref.sourceHarness, sessions);
  }
  return [...byHarness.entries()].map(([harness, sessions]) => ({
    harness,
    sessionCount: sessions.size,
  }));
}
