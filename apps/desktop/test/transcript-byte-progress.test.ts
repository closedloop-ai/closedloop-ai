import assert from "node:assert/strict";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { test } from "vitest";
import {
  type TranscriptByteInventory,
  TranscriptExclusionReason,
  TranscriptHarnessOutcome,
  TranscriptInventoryCompleteness,
} from "../src/main/transcript-sync/transcript-byte-inventory-types.js";
import {
  ByteProgressKind,
  createParseProgress,
  createUploadProgress,
  summarizeUploadProgress,
  type TranscriptUploadCursor,
} from "../src/main/transcript-sync/transcript-byte-progress.js";
import { ARCHIVE_CAPABLE_HARNESSES } from "../src/main/transcript-sync/transcript-harness-probe.js";
import {
  redactedArchiveCursorTargetId,
  subagentFileKey,
  TRANSCRIPT_MAIN_FILE_KEY,
  TranscriptSourceHarness,
  transcriptQueueKey,
} from "../src/main/transcript-sync/transcript-sync-types.js";

const REVISION = 4;

function inventory(
  overrides: Partial<TranscriptByteInventory> = {}
): TranscriptByteInventory {
  return {
    inventoryRevision: REVISION,
    parseCompleteness: TranscriptInventoryCompleteness.Complete,
    uploadCompleteness: TranscriptInventoryCompleteness.Complete,
    evidence: [
      {
        harness: TranscriptSourceHarness.Claude,
        outcome: TranscriptHarnessOutcome.Measured,
      },
    ],
    impairments: [],
    enumeratedHarnesses: ARCHIVE_CAPABLE_HARNESSES,
    discoveredBytes: 1000,
    eligibleParseBytes: 1000,
    excludedBytes: 0,
    exclusionsByReason: {
      [TranscriptExclusionReason.Unreadable]: { files: 0, bytes: 0 },
      [TranscriptExclusionReason.Symlink]: { files: 0, bytes: 0 },
      [TranscriptExclusionReason.NotRegularFile]: { files: 0, bytes: 0 },
      [TranscriptExclusionReason.Unstable]: { files: 0, bytes: 0 },
      [TranscriptExclusionReason.Empty]: { files: 0, bytes: 0 },
      [TranscriptExclusionReason.ImplausibleSize]: { files: 0, bytes: 0 },
    },
    physicalBytes: 1000,
    attributableRawBytes: 1000,
    sessionsByHarness: [],
    uploadExclusionsByReason: {
      [TranscriptExclusionReason.Unreadable]: { files: 0, bytes: 0 },
      [TranscriptExclusionReason.Symlink]: { files: 0, bytes: 0 },
      [TranscriptExclusionReason.NotRegularFile]: { files: 0, bytes: 0 },
      [TranscriptExclusionReason.Unstable]: { files: 0, bytes: 0 },
      [TranscriptExclusionReason.Empty]: { files: 0, bytes: 0 },
      [TranscriptExclusionReason.ImplausibleSize]: { files: 0, bytes: 0 },
    },
    eligibleFiles: [
      {
        externalSessionId: "sess-1",
        fileKey: TRANSCRIPT_MAIN_FILE_KEY,
        bytes: 600,
      },
      {
        externalSessionId: "sess-2",
        fileKey: TRANSCRIPT_MAIN_FILE_KEY,
        bytes: 400,
      },
    ],
    ...overrides,
  };
}

const COMPUTE_TARGET = "compute-target-1";
const SYNCED_TARGET = redactedArchiveCursorTargetId(COMPUTE_TARGET);

function cursor(
  externalSessionId: string,
  syncedByteOffset: number,
  caughtUp = false,
  fileKey = TRANSCRIPT_MAIN_FILE_KEY,
  syncedComputeTargetId: string | null = SYNCED_TARGET
): TranscriptUploadCursor {
  return {
    externalSessionId,
    fileKey,
    syncedByteOffset,
    caughtUp,
    syncedComputeTargetId,
  };
}

test("parse progress ignores a report carrying a superseded revision", () => {
  const fold = createParseProgress(inventory());

  fold.report(REVISION, 500);
  const stale = fold.report(REVISION - 1, 900);

  assert.equal(
    stale.kind === ByteProgressKind.Measured ? stale.processedBytes : null,
    500
  );
});

test("parse progress rejects an impossible value instead of clamping it", () => {
  for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY, 1.5, 1001]) {
    const fold = createParseProgress(inventory());
    const state = fold.report(REVISION, bad);
    assert.equal(
      state.kind,
      ByteProgressKind.Indeterminate,
      `expected ${bad} to be rejected`
    );
  }
});

test("parse progress rejects a value past the safe-integer range", () => {
  const fold = createParseProgress(
    inventory({ eligibleParseBytes: Number.MAX_SAFE_INTEGER })
  );

  assert.equal(
    fold.report(REVISION, Number.MAX_SAFE_INTEGER + 2).kind,
    ByteProgressKind.Indeterminate
  );
});

test("a withdrawn parse claim cannot be re-stated lower within one revision", () => {
  const fold = createParseProgress(inventory());

  fold.report(REVISION, 900);
  assert.equal(fold.report(REVISION, -5).kind, ByteProgressKind.Indeterminate);
  const recovered = fold.report(REVISION, 500);

  assert.equal(
    recovered.kind === ByteProgressKind.Measured
      ? recovered.processedBytes
      : null,
    900
  );
});

test("a new inventory revision starts a fresh high-water mark", () => {
  const first = createParseProgress(inventory());
  first.report(REVISION, 900);
  const second = createParseProgress(
    inventory({ inventoryRevision: REVISION + 1 })
  );

  const state = second.report(REVISION + 1, 100);

  assert.equal(
    state.kind === ByteProgressKind.Measured ? state.processedBytes : null,
    100
  );
});

test("a corpus with nothing to parse is empty, not zero of zero", () => {
  const fold = createParseProgress(inventory({ eligibleParseBytes: 0 }));

  assert.equal(fold.current().kind, ByteProgressKind.Empty);
  assert.equal(fold.report(REVISION, 0).kind, ByteProgressKind.Empty);
});

test("a short measurement still measures over the bytes it did see", () => {
  const fold = createParseProgress(
    inventory({ parseCompleteness: TranscriptInventoryCompleteness.Partial })
  );

  const state = fold.report(REVISION, 500);

  assert.equal(state.kind, ByteProgressKind.Measured);
  assert.deepEqual(
    state.kind === ByteProgressKind.Measured
      ? {
          processedBytes: state.processedBytes,
          ratio: state.ratio,
          totalBytes: state.totalBytes,
        }
      : null,
    { processedBytes: 500, ratio: 0.5, totalBytes: 1000 }
  );
});

test("a measurement that saw nothing at all never yields a parse ratio", () => {
  const fold = createParseProgress(
    inventory({
      parseCompleteness: TranscriptInventoryCompleteness.Unavailable,
    })
  );

  assert.equal(fold.current().kind, ByteProgressKind.Indeterminate);
  assert.equal(fold.report(REVISION, 500).kind, ByteProgressKind.Indeterminate);
});

test("a short measurement holding zero eligible bytes is indeterminate, not empty", () => {
  const fold = createParseProgress(
    inventory({
      eligibleParseBytes: 0,
      parseCompleteness: TranscriptInventoryCompleteness.Partial,
    })
  );

  assert.equal(fold.current().kind, ByteProgressKind.Indeterminate);
  assert.equal(fold.report(REVISION, 0).kind, ByteProgressKind.Indeterminate);
});

test("a short measurement still rejects a numerator that outruns it", () => {
  const fold = createParseProgress(
    inventory({ parseCompleteness: TranscriptInventoryCompleteness.Partial })
  );

  assert.equal(fold.report(REVISION, 500).kind, ByteProgressKind.Measured);
  assert.equal(
    fold.report(REVISION, 1001).kind,
    ByteProgressKind.Indeterminate
  );
});

test("pre-consent reports a true zero against the real total, not unknown", () => {
  const state = summarizeUploadProgress(
    inventory(),
    [],
    DataSyncLevel.Full,
    COMPUTE_TARGET
  );

  assert.equal(state.kind, ByteProgressKind.Measured);
  assert.deepEqual(
    state.kind === ByteProgressKind.Measured
      ? { sent: state.sentBytes, total: state.totalBytes, ratio: state.ratio }
      : null,
    { sent: 0, total: 1000, ratio: 0 }
  );
});

test("uploaded bytes past the raw total clamp to 100 percent", () => {
  const state = summarizeUploadProgress(
    inventory(),
    [cursor("sess-1", 700), cursor("sess-2", 500)],
    DataSyncLevel.Full,
    COMPUTE_TARGET
  );

  assert.equal(state.kind, ByteProgressKind.Measured);
  assert.equal(
    state.kind === ByteProgressKind.Measured ? state.ratio : null,
    1
  );
});

test("an over-total sum clamps the sent bytes too, not only the ratio", () => {
  const state = summarizeUploadProgress(
    inventory(),
    [cursor("sess-1", 700), cursor("sess-2", 500)],
    DataSyncLevel.Full,
    COMPUTE_TARGET
  );

  assert.equal(
    state.kind === ByteProgressKind.Measured ? state.sentBytes : null,
    1000
  );
  assert.equal(
    state.kind === ByteProgressKind.Measured
      ? state.sentBytes <= state.totalBytes
      : null,
    true
  );
});

test("an impossible report against an empty corpus is not swallowed", () => {
  const fold = createParseProgress(inventory({ eligibleParseBytes: 0 }));

  assert.equal(fold.report(REVISION, 500).kind, ByteProgressKind.Indeterminate);
});

test("clamping an over-total ratio never invalidates the measurement", () => {
  const state = summarizeUploadProgress(
    inventory(),
    [cursor("sess-1", 5000)],
    DataSyncLevel.Full,
    COMPUTE_TARGET
  );

  assert.equal(state.kind, ByteProgressKind.Measured);
  assert.notEqual(state.kind, ByteProgressKind.Indeterminate);
});

test("every eligible file caught up reports complete whatever the ratio says", () => {
  const state = summarizeUploadProgress(
    inventory(),
    [cursor("sess-1", 599, true), cursor("sess-2", 399, true)],
    DataSyncLevel.Full,
    COMPUTE_TARGET
  );

  assert.equal(state.kind, ByteProgressKind.Measured);
  assert.equal(
    state.kind === ByteProgressKind.Measured ? state.ratio : null,
    1
  );
  assert.equal(
    state.kind === ByteProgressKind.Measured ? state.complete : null,
    true
  );
});

test("one file short of caught up is not complete", () => {
  const state = summarizeUploadProgress(
    inventory(),
    [cursor("sess-1", 600, true), cursor("sess-2", 200, false)],
    DataSyncLevel.Full,
    COMPUTE_TARGET
  );

  assert.equal(
    state.kind === ByteProgressKind.Measured ? state.complete : null,
    false
  );
  assert.equal(
    state.kind === ByteProgressKind.Measured ? state.ratio : null,
    0.8
  );
});

test("a corrupt cursor makes the whole numerator indeterminate", () => {
  // and counted. Clamping absorbs redaction noise; it is not a licence to state
  for (const bad of [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 2]) {
    const state = summarizeUploadProgress(
      inventory(),
      [cursor("sess-1", bad), cursor("sess-2", 400)],
      DataSyncLevel.Full,
      COMPUTE_TARGET
    );
    assert.equal(
      state.kind,
      ByteProgressKind.Indeterminate,
      `expected ${bad} to make the sum indeterminate`
    );
    assert.equal(
      state.kind === ByteProgressKind.Indeterminate ? state.droppedRows : null,
      1,
      "the reason travels with the state, so it cannot be rendered as decoration"
    );
  }
});

test("indeterminate for another reason omits droppedRows rather than saying 0", () => {
  const partial = { ...inventory(), uploadCompleteness: "partial" as const };
  const state = summarizeUploadProgress(
    partial,
    [],
    DataSyncLevel.Full,
    COMPUTE_TARGET
  );

  assert.equal(state.kind, ByteProgressKind.Indeterminate);
  assert.equal("droppedRows" in state, false);
});

test("a cursor for a file outside the eligible set contributes nothing", () => {
  const state = summarizeUploadProgress(
    inventory(),
    [cursor("sess-1", 600, true), cursor("other-session", 999, true)],
    DataSyncLevel.Full,
    COMPUTE_TARGET
  );

  assert.equal(
    state.kind === ByteProgressKind.Measured ? state.sentBytes : null,
    600
  );
  assert.equal(
    state.kind === ByteProgressKind.Measured ? state.complete : null,
    false
  );
});

test("a level that sends no transcripts has no upload progress at all", () => {
  for (const level of [
    DataSyncLevel.Off,
    DataSyncLevel.Metadata,
    DataSyncLevel.Redacted,
  ]) {
    const state = summarizeUploadProgress(
      inventory(),
      [cursor("sess-1", 600, true)],
      level,
      COMPUTE_TARGET
    );
    assert.equal(
      state.kind,
      ByteProgressKind.NotApplicable,
      `expected ${level} to have no upload progress`
    );
  }
});

test("an unmaterialized OpenCode projection blocks upload progress and nothing else", () => {
  const preConsent = inventory({
    parseCompleteness: TranscriptInventoryCompleteness.Complete,
    uploadCompleteness: TranscriptInventoryCompleteness.Partial,
  });

  const parse = createParseProgress(preConsent).report(REVISION, 250);
  assert.equal(parse.kind, ByteProgressKind.Measured);
  assert.equal(
    parse.kind === ByteProgressKind.Measured ? parse.processedBytes : null,
    250
  );

  const full = summarizeUploadProgress(
    preConsent,
    [],
    DataSyncLevel.Full,
    COMPUTE_TARGET
  );
  assert.equal(full.kind, ByteProgressKind.Indeterminate);
  assert.equal("droppedRows" in full, false, "not a corrupt-cursor cause");

  const metadata = summarizeUploadProgress(
    preConsent,
    [],
    DataSyncLevel.Metadata,
    COMPUTE_TARGET
  );
  assert.equal(metadata.kind, ByteProgressKind.Indeterminate);
});

test("a short upload measurement yields no upload progress", () => {
  const state = summarizeUploadProgress(
    inventory({ uploadCompleteness: TranscriptInventoryCompleteness.Partial }),
    [cursor("sess-1", 600)],
    DataSyncLevel.Full,
    COMPUTE_TARGET
  );

  assert.equal(state.kind, ByteProgressKind.Indeterminate);
});

test("upload progress keeps a high-water mark within one revision", () => {
  const fold = createUploadProgress(
    inventory(),
    DataSyncLevel.Full,
    COMPUTE_TARGET
  );

  fold.report(REVISION, [cursor("sess-1", 600)]);
  const dipped = fold.report(REVISION, [cursor("sess-1", 100)]);

  assert.equal(
    dipped.kind === ByteProgressKind.Measured ? dipped.ratio : null,
    0.6
  );
});

test("upload progress ignores a report from a superseded revision", () => {
  const fold = createUploadProgress(
    inventory(),
    DataSyncLevel.Full,
    COMPUTE_TARGET
  );

  fold.report(REVISION, [cursor("sess-1", 600)]);
  const stale = fold.report(REVISION - 1, [cursor("sess-1", 1000, true)]);

  assert.equal(
    stale.kind === ByteProgressKind.Measured ? stale.ratio : null,
    0.6
  );
});

test("the archive-row key cannot collide across a separator boundary", () => {
  assert.notEqual(
    transcriptQueueKey("a", "b:c"),
    transcriptQueueKey("a:b", "c")
  );
  assert.notEqual(
    transcriptQueueKey("a b", "c"),
    transcriptQueueKey("a", "b c")
  );
});

test("upload matching uses the same key builder as the eligible set", () => {
  const withOddIds = inventory({
    eligibleFiles: [
      {
        externalSessionId: "sess 1",
        fileKey: subagentFileKey("a b"),
        bytes: 1000,
      },
    ],
    attributableRawBytes: 1000,
  });

  const state = summarizeUploadProgress(
    withOddIds,
    [cursor("sess 1", 1000, true, subagentFileKey("a b"))],
    DataSyncLevel.Full,
    COMPUTE_TARGET
  );

  assert.equal(
    state.kind === ByteProgressKind.Measured ? state.sentBytes : null,
    1000
  );
});

test("the upload high-water mark stays a whole byte count", () => {
  const thirds = inventory({
    eligibleFiles: [
      {
        externalSessionId: "sess-1",
        fileKey: TRANSCRIPT_MAIN_FILE_KEY,
        bytes: 3000,
      },
    ],
    attributableRawBytes: 3000,
  });
  const fold = createUploadProgress(thirds, DataSyncLevel.Full, COMPUTE_TARGET);

  fold.report(REVISION, [cursor("sess-1", 1000)]);
  const dipped = fold.report(REVISION, [cursor("sess-1", 10)]);

  const sent =
    dipped.kind === ByteProgressKind.Measured ? dipped.sentBytes : Number.NaN;
  assert.equal(sent, 1000);
  assert.equal(Number.isSafeInteger(sent), true);
});

test("a completed upload does not un-complete within one revision", () => {
  const fold = createUploadProgress(
    inventory(),
    DataSyncLevel.Full,
    COMPUTE_TARGET
  );

  fold.report(REVISION, [
    cursor("sess-1", 600, true),
    cursor("sess-2", 400, true),
  ]);
  const later = fold.report(REVISION, [cursor("sess-1", 600, true)]);

  assert.equal(
    later.kind === ByteProgressKind.Measured ? later.complete : null,
    true
  );
  assert.equal(
    later.kind === ByteProgressKind.Measured ? later.ratio : null,
    1
  );
});

test("another compute target's cursor is never credited to this machine", () => {
  const state = summarizeUploadProgress(
    inventory(),
    [
      cursor(
        "sess-1",
        600,
        true,
        TRANSCRIPT_MAIN_FILE_KEY,
        redactedArchiveCursorTargetId("other-target")
      ),
      cursor("sess-2", 400, true),
    ],
    DataSyncLevel.Full,
    COMPUTE_TARGET
  );

  assert.equal(
    state.kind === ByteProgressKind.Measured ? state.sentBytes : null,
    400
  );
  assert.equal(
    state.kind === ByteProgressKind.Measured ? state.complete : null,
    false
  );
});

test("a foreign-target cursor is skipped, not counted as a corrupt row", () => {
  const state = summarizeUploadProgress(
    inventory(),
    [
      cursor(
        "sess-1",
        600,
        true,
        TRANSCRIPT_MAIN_FILE_KEY,
        redactedArchiveCursorTargetId("other-target")
      ),
    ],
    DataSyncLevel.Full,
    COMPUTE_TARGET
  );

  assert.equal(state.kind, ByteProgressKind.Measured);
  assert.equal(
    state.kind === ByteProgressKind.Measured ? state.sentBytes : null,
    0,
    "somebody else's progress is not this machine's"
  );
});

test("a pre-redaction cursor is not credited", () => {
  for (const staleTarget of [null, COMPUTE_TARGET]) {
    const state = summarizeUploadProgress(
      inventory(),
      [cursor("sess-1", 600, true, TRANSCRIPT_MAIN_FILE_KEY, staleTarget)],
      DataSyncLevel.Full,
      COMPUTE_TARGET
    );

    assert.equal(
      state.kind === ByteProgressKind.Measured ? state.sentBytes : null,
      0,
      `expected ${staleTarget} to be treated as a stale cursor`
    );
  }
});

test("a complete upload reports its total, not the redacted short sum", () => {
  const state = summarizeUploadProgress(
    inventory(),
    [cursor("sess-1", 599, true), cursor("sess-2", 399, true)],
    DataSyncLevel.Full,
    COMPUTE_TARGET
  );

  assert.equal(state.kind, ByteProgressKind.Measured);
  assert.deepEqual(
    state.kind === ByteProgressKind.Measured
      ? {
          sent: state.sentBytes,
          total: state.totalBytes,
          ratio: state.ratio,
          complete: state.complete,
        }
      : null,
    { sent: 1000, total: 1000, ratio: 1, complete: true },
    "every renderable number follows the completion state, or none of them do"
  );
});

test("an incomplete upload still reports the bytes actually acked", () => {
  const state = summarizeUploadProgress(
    inventory(),
    [cursor("sess-1", 400, false)],
    DataSyncLevel.Full,
    COMPUTE_TARGET
  );

  assert.deepEqual(
    state.kind === ByteProgressKind.Measured
      ? { sent: state.sentBytes, complete: state.complete }
      : null,
    { sent: 400, complete: false }
  );
});

test("the sticky completion flag cannot outlive the number beside it", () => {
  const fold = createUploadProgress(
    inventory(),
    DataSyncLevel.Full,
    COMPUTE_TARGET
  );
  const revision = inventory().inventoryRevision;

  fold.report(revision, [
    cursor("sess-1", 599, true),
    cursor("sess-2", 399, true),
  ]);
  const after = fold.report(revision, [cursor("sess-1", 100, false)]);

  assert.deepEqual(
    after.kind === ByteProgressKind.Measured
      ? { sent: after.sentBytes, complete: after.complete, ratio: after.ratio }
      : null,
    { sent: 1000, complete: true, ratio: 1 }
  );
});
