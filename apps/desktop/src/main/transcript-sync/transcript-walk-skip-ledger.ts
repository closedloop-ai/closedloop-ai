import {
  DirectoryWalkSkipReason,
  type DirectoryWalkSkipSink,
} from "../collectors/engine/directory-walk-skip.js";
import {
  type TranscriptByteLane,
  TranscriptImpairmentReason,
  type TranscriptInventoryImpairment,
} from "./transcript-byte-inventory-types.js";
import type { TranscriptSourceHarness } from "./transcript-sync-types.js";

export type TranscriptWalkSkipLedger = {
  sinkFor: (
    harness: TranscriptSourceHarness,
    lane?: TranscriptByteLane
  ) => DirectoryWalkSkipSink;
  impairments: () => TranscriptInventoryImpairment[];
};

const IMPAIRMENT_FOR_SKIP: Readonly<
  Record<DirectoryWalkSkipReason, TranscriptImpairmentReason>
> = {
  [DirectoryWalkSkipReason.ReadError]:
    TranscriptImpairmentReason.SubtreeUnreadable,
  [DirectoryWalkSkipReason.MaxDepth]:
    TranscriptImpairmentReason.SubtreeDepthTruncated,
};

export function createTranscriptWalkSkipLedger(): TranscriptWalkSkipLedger {
  const dirsByKey = new Map<
    string,
    {
      harness: TranscriptSourceHarness;
      reason: TranscriptImpairmentReason;
      lane?: TranscriptByteLane;
      dirs: Set<string>;
    }
  >();
  return {
    sinkFor: (harness, lane) => (dir, reason) => {
      const impairment = IMPAIRMENT_FOR_SKIP[reason];
      const key = `${harness} ${impairment} ${lane ?? ""}`;
      const entry = dirsByKey.get(key) ?? {
        harness,
        reason: impairment,
        dirs: new Set<string>(),
        ...(lane ? { lane } : {}),
      };
      entry.dirs.add(dir);
      dirsByKey.set(key, entry);
    },
    impairments: () =>
      [...dirsByKey.values()].map((entry) => ({
        reason: entry.reason,
        harness: entry.harness,
        count: entry.dirs.size,
        ...(entry.lane ? { lane: entry.lane } : {}),
      })),
  };
}
