import { TranscriptUploadStatus } from "@repo/api/src/types/desktop-transcripts";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { describe, expect, it } from "vitest";
import { deriveTranscriptArchiveProgress } from "./transcript-archive-progress";

const row = (syncedByteOffset: bigint, rawByteSize: bigint | null) => ({
  syncedByteOffset,
  rawByteSize,
  uploadStatus: TranscriptUploadStatus.Uploaded,
  permanentFailureReason: null,
});

const inFlightRow = (
  syncedByteOffset: bigint,
  uploadStatus:
    | typeof TranscriptUploadStatus.Pending
    | typeof TranscriptUploadStatus.Uploading
    | typeof TranscriptUploadStatus.Failed = TranscriptUploadStatus.Uploading
) => ({
  syncedByteOffset,
  rawByteSize: null,
  uploadStatus,
  permanentFailureReason: null,
});

const unrecoverableRow = (
  syncedByteOffset: bigint,
  permanentFailureReason: string | null = TranscriptSkipReason.TooLarge,
  rawByteSize: bigint | null = null
) => ({
  syncedByteOffset,
  rawByteSize,
  uploadStatus: TranscriptUploadStatus.Skipped,
  permanentFailureReason,
});

describe("deriveTranscriptArchiveProgress", () => {
  it("returns null when the session has no archive rows at all", () => {
    expect(deriveTranscriptArchiveProgress([])).toBeNull();
  });

  it("sums verified and observed bytes across every file of the session", () => {
    expect(
      deriveTranscriptArchiveProgress([row(100n, 400n), row(250n, 250n)])
    ).toEqual({
      archivedByteOffset: 350,
      observedByteSize: 650,
      fileCount: 2,
      reportingFileCount: 2,
      unrecoverableFileCount: 0,
    });
  });

  it("reports a real zero when rows exist and no byte is verified yet", () => {
    expect(deriveTranscriptArchiveProgress([row(0n, 900n)])).toEqual({
      archivedByteOffset: 0,
      observedByteSize: 900,
      fileCount: 1,
      reportingFileCount: 1,
      unrecoverableFileCount: 0,
    });
  });

  it("withholds observedByteSize when any row has not reported its size", () => {
    const progress = deriveTranscriptArchiveProgress([
      row(100n, 400n),
      row(50n, null),
    ]);
    expect(progress).toEqual({
      archivedByteOffset: 150,
      observedByteSize: null,
      fileCount: 2,
      reportingFileCount: 1,
      unrecoverableFileCount: 0,
    });
  });

  it("withholds a total past the safe-integer range instead of rounding it", () => {
    const huge = BigInt(Number.MAX_SAFE_INTEGER);
    const progress = deriveTranscriptArchiveProgress([
      row(huge, huge),
      row(2n, 2n),
    ]);
    expect(progress?.archivedByteOffset).toBeNull();
    expect(progress?.observedByteSize).toBeNull();
    expect(progress?.fileCount).toBe(2);
  });
  it("does not throw when a row hands over a number instead of a BigInt", () => {
    const mixed = [
      { syncedByteOffset: 100, rawByteSize: 400 },
      row(250n, 250n),
    ] as unknown as Parameters<typeof deriveTranscriptArchiveProgress>[0];
    expect(() => deriveTranscriptArchiveProgress(mixed)).not.toThrow();
    expect(deriveTranscriptArchiveProgress(mixed)).toEqual({
      archivedByteOffset: 350,
      observedByteSize: 650,
      fileCount: 2,
      reportingFileCount: 2,
      unrecoverableFileCount: 0,
    });
  });

  it("serves the response with the figures withheld when a row carries neither field", () => {
    const partial = [{}, row(250n, 250n)] as unknown as Parameters<
      typeof deriveTranscriptArchiveProgress
    >[0];
    expect(deriveTranscriptArchiveProgress(partial)).toEqual({
      archivedByteOffset: null,
      observedByteSize: null,
      fileCount: 2,
      reportingFileCount: 1,
      unrecoverableFileCount: 0,
    });
  });

  it("withholds the NUMERATOR rather than understating it when one offset is unusable", () => {
    const corrupt = [
      { syncedByteOffset: -1n, rawByteSize: 400n },
      row(250n, 250n),
    ] as unknown as Parameters<typeof deriveTranscriptArchiveProgress>[0];
    expect(deriveTranscriptArchiveProgress(corrupt)).toEqual({
      archivedByteOffset: null,
      observedByteSize: 650,
      fileCount: 2,
      reportingFileCount: 2,
      unrecoverableFileCount: 0,
    });
  });

  it("refuses a fractional byte count rather than treating it as a measurement", () => {
    const fractional = [
      { syncedByteOffset: 1.5, rawByteSize: 400n },
    ] as unknown as Parameters<typeof deriveTranscriptArchiveProgress>[0];
    expect(
      deriveTranscriptArchiveProgress(fractional)?.archivedByteOffset
    ).toBeNull();
  });
});

describe("deriveTranscriptArchiveProgress — counting a size that is never coming (ISS-11089)", () => {
  it("STILL WITHHOLDS the denominator past a dead file, and counts the file instead", () => {
    const progress = deriveTranscriptArchiveProgress([
      row(400n, 400n),
      row(250n, 250n),
      unrecoverableRow(0n, TranscriptSkipReason.TooLarge),
    ]);
    expect(progress).toEqual({
      archivedByteOffset: 650,
      observedByteSize: null,
      fileCount: 3,
      reportingFileCount: 2,
      unrecoverableFileCount: 1,
    });
  });

  it("counts every hard terminal reason, including an unknown one", () => {
    const progress = deriveTranscriptArchiveProgress([
      row(400n, 400n),
      unrecoverableRow(0n, TranscriptSkipReason.SourceGone),
      unrecoverableRow(0n, TranscriptSkipReason.RetriesExhausted),
      unrecoverableRow(0n, null),
      unrecoverableRow(0n, "a_reason_this_build_does_not_know"),
    ]);
    expect(progress?.observedByteSize).toBeNull();
    expect(progress?.unrecoverableFileCount).toBe(4);
    expect(progress?.fileCount).toBe(5);
    expect(progress?.reportingFileCount).toBe(1);
  });

  it("keeps today's behaviour for an in-flight upload, with nothing counted", () => {
    for (const status of [
      TranscriptUploadStatus.Pending,
      TranscriptUploadStatus.Uploading,
      TranscriptUploadStatus.Failed,
    ] as const) {
      expect(
        deriveTranscriptArchiveProgress([
          row(400n, 400n),
          inFlightRow(50n, status),
        ])
      ).toEqual({
        archivedByteOffset: 450,
        observedByteSize: null,
        fileCount: 2,
        reportingFileCount: 1,
        unrecoverableFileCount: 0,
      });
    }
  });

  it("does NOT count a RECOVERABLE skip, which is still coming", () => {
    for (const reason of [
      TranscriptSkipReason.MaterializedSourceUnavailable,
      TranscriptSkipReason.EnvironmentUnavailable,
    ] as const) {
      expect(
        deriveTranscriptArchiveProgress([
          row(400n, 400n),
          unrecoverableRow(0n, reason),
        ])
      ).toEqual({
        archivedByteOffset: 400,
        observedByteSize: null,
        fileCount: 2,
        reportingFileCount: 1,
        unrecoverableFileCount: 0,
      });
    }
  });

  it("still withholds when an in-flight row sits beside an unrecoverable one", () => {
    const progress = deriveTranscriptArchiveProgress([
      row(400n, 400n),
      inFlightRow(10n),
      unrecoverableRow(0n),
    ]);
    expect(progress).toEqual({
      archivedByteOffset: 410,
      observedByteSize: null,
      fileCount: 3,
      reportingFileCount: 1,
      unrecoverableFileCount: 1,
    });
  });

  it("sums an unrecoverable file that DID report a size, and counts it WITHOUT claiming the denominator is short", () => {
    expect(
      deriveTranscriptArchiveProgress([
        row(400n, 400n),
        unrecoverableRow(900n, TranscriptSkipReason.TooLarge, 900n),
      ])
    ).toEqual({
      archivedByteOffset: 1300,
      observedByteSize: 1300,
      fileCount: 2,
      reportingFileCount: 2,
      unrecoverableFileCount: 1,
    });
  });

  it("withholds a CORRUPT size on an unrecoverable row instead of dropping it", () => {
    const corrupt = [
      row(400n, 400n),
      unrecoverableRow(0n, TranscriptSkipReason.TooLarge, -1n),
    ] as unknown as Parameters<typeof deriveTranscriptArchiveProgress>[0];
    const progress = deriveTranscriptArchiveProgress(corrupt);
    expect(progress?.observedByteSize).toBeNull();
    expect(progress?.archivedByteOffset).toBe(400);
    expect(progress?.unrecoverableFileCount).toBe(1);
    expect(progress?.reportingFileCount).toBe(1);
  });

  it("refuses every impossible size on an unrecoverable row, not just the two everyone remembers", () => {
    for (const bad of [
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      "",
      Number.MAX_SAFE_INTEGER + 1,
    ] as const) {
      const rows = [
        row(400n, 400n),
        unrecoverableRow(
          0n,
          TranscriptSkipReason.TooLarge,
          bad as unknown as bigint
        ),
      ] as unknown as Parameters<typeof deriveTranscriptArchiveProgress>[0];
      const progress = deriveTranscriptArchiveProgress(rows);
      expect(progress?.observedByteSize).toBeNull();
      expect(progress?.archivedByteOffset).toBe(400);
      expect(progress?.unrecoverableFileCount).toBe(1);
      expect(progress?.reportingFileCount).toBe(1);
    }
  });

  it("withholds rather than publishing a 0 when NO file reported a size", () => {
    expect(
      deriveTranscriptArchiveProgress([
        unrecoverableRow(0n),
        unrecoverableRow(0n),
      ])
    ).toEqual({
      archivedByteOffset: 0,
      observedByteSize: null,
      fileCount: 2,
      reportingFileCount: 0,
      unrecoverableFileCount: 2,
    });
  });
});
