import { describe, expect, it } from "vitest";
import {
  asTranscriptForbiddenCode,
  isMaterializedTranscriptHarness,
  TranscriptAvailability,
  TranscriptForbiddenCode,
  TranscriptUploadStatus,
  transcriptAccessResponseSchema,
  transcriptAvailabilitySummarySchema,
  transcriptCompleteRequestSchema,
  transcriptSkipRequestSchema,
  transcriptSkipResponseSchema,
} from "./desktop-transcripts";
import {
  isRecoverableTranscriptSkipReason,
  TranscriptSkipReason,
  toKnownTranscriptSkipReason,
} from "./transcript-skip-reason-constants.ts";

const KNOWN_FILE = {
  fileKey: "main",
  availability: TranscriptAvailability.PermanentlyUnavailable,
  url: null,
  byteSize: null,
  rawSha256: null,
  uploadedAt: null,
  lastObservedAt: null,
  permanentFailureReason: TranscriptSkipReason.RetriesExhausted,
};

describe("transcript read schemas vs unknown skip reasons (ISS-4621)", () => {
  it("parses a descriptor with an UNKNOWN reason, degrading the reason to null (prior-client shape)", () => {
    const parsed = transcriptAccessResponseSchema.safeParse({
      sessionId: "session-1",
      files: [
        { ...KNOWN_FILE, permanentFailureReason: "some_future_reason" },
        KNOWN_FILE,
      ],
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.files[0]?.permanentFailureReason).toBeNull();
      expect(parsed.data.files[1]?.permanentFailureReason).toBe(
        TranscriptSkipReason.RetriesExhausted
      );
    }
  });

  it("keeps every known reason intact on the availability summary schema", () => {
    for (const reason of Object.values(TranscriptSkipReason)) {
      const parsed = transcriptAvailabilitySummarySchema.safeParse({
        fileKey: "main",
        availability: TranscriptAvailability.PermanentlyUnavailable,
        uploadedAt: null,
        permanentFailureReason: reason,
      });
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data.permanentFailureReason).toBe(reason);
      }
    }
  });

  it("degrades an unknown reason to null on the availability summary schema", () => {
    const parsed = transcriptAvailabilitySummarySchema.safeParse({
      fileKey: "main",
      availability: TranscriptAvailability.PermanentlyUnavailable,
      uploadedAt: null,
      permanentFailureReason: "some_future_reason",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.permanentFailureReason).toBeNull();
    }
  });

  it("toKnownTranscriptSkipReason narrows known values and nulls everything else", () => {
    expect(toKnownTranscriptSkipReason(TranscriptSkipReason.TooLarge)).toBe(
      TranscriptSkipReason.TooLarge
    );
    expect(toKnownTranscriptSkipReason("some_future_reason")).toBeNull();
    expect(toKnownTranscriptSkipReason(null)).toBeNull();
    expect(toKnownTranscriptSkipReason(undefined)).toBeNull();
  });

  it("the WRITE schema still rejects unknown reasons (server never persists labels it cannot serve)", () => {
    const parsed = transcriptSkipRequestSchema.safeParse({
      computeTargetId: "11111111-1111-7111-8111-111111111111",
      externalSessionId: "session-1",
      fileKey: "main",
      sourceHarness: "claude",
      reason: "some_future_reason",
    });
    expect(parsed.success).toBe(false);
  });

  it("the WRITE schema ACCEPTS materialized_source_unavailable (server-ready before desktop emits it)", () => {
    const parsed = transcriptSkipRequestSchema.safeParse({
      computeTargetId: "11111111-1111-7111-8111-111111111111",
      externalSessionId: "session-1",
      fileKey: "main",
      sourceHarness: "opencode",
      reason: TranscriptSkipReason.MaterializedSourceUnavailable,
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.reason).toBe(
        TranscriptSkipReason.MaterializedSourceUnavailable
      );
    }
  });

  it("this build's reader narrows materialized_source_unavailable to itself, and an OLD client degrades the same wire value to null", () => {
    expect(
      toKnownTranscriptSkipReason(
        TranscriptSkipReason.MaterializedSourceUnavailable
      )
    ).toBe(TranscriptSkipReason.MaterializedSourceUnavailable);
    const olderClientView = transcriptAccessResponseSchema.safeParse({
      sessionId: "session-1",
      files: [
        {
          ...KNOWN_FILE,
          permanentFailureReason: "materialized_source_unavailable_future_only",
        },
      ],
    });
    expect(olderClientView.success).toBe(true);
    if (olderClientView.success) {
      expect(olderClientView.data.files[0]?.permanentFailureReason).toBeNull();
    }
  });
});

describe("ISS-4820: skip reason classification + reason/harness pairing", () => {
  const IDENTITY = {
    computeTargetId: "11111111-1111-7111-8111-111111111111",
    externalSessionId: "session-1",
    fileKey: "main",
  };

  it("classifies the two regenerable/resumable reasons as recoverable; every other is hard", () => {
    for (const reason of [
      TranscriptSkipReason.MaterializedSourceUnavailable,
      TranscriptSkipReason.EnvironmentUnavailable,
    ]) {
      expect(isRecoverableTranscriptSkipReason(reason)).toBe(true);
    }
    for (const reason of [
      TranscriptSkipReason.TooLarge,
      TranscriptSkipReason.SourceGone,
      TranscriptSkipReason.RetriesExhausted,
    ]) {
      expect(isRecoverableTranscriptSkipReason(reason)).toBe(false);
    }
  });

  it("treats only a materialized harness as regenerable (unknown harness is NOT)", () => {
    expect(isMaterializedTranscriptHarness("opencode")).toBe(true);
    expect(isMaterializedTranscriptHarness("claude")).toBe(false);
    expect(isMaterializedTranscriptHarness("codex")).toBe(false);
    expect(isMaterializedTranscriptHarness("some_future_harness")).toBe(false);
  });

  it("REJECTS materialized_source_unavailable paired with a raw (non-materialized) harness", () => {
    for (const sourceHarness of ["claude", "codex", "some_future_harness"]) {
      const parsed = transcriptSkipRequestSchema.safeParse({
        ...IDENTITY,
        sourceHarness,
        reason: TranscriptSkipReason.MaterializedSourceUnavailable,
      });
      expect(parsed.success).toBe(false);
    }
  });

  it("ACCEPTS environment_unavailable on a RAW harness — the pairing rule is one reason wide, not all recoverable ones", () => {
    for (const sourceHarness of [
      "claude",
      "codex",
      "opencode",
      "some_future_harness",
    ]) {
      const parsed = transcriptSkipRequestSchema.safeParse({
        ...IDENTITY,
        sourceHarness,
        reason: TranscriptSkipReason.EnvironmentUnavailable,
      });
      expect(parsed.success).toBe(true);
    }
  });

  it("still ACCEPTS every OLD payload shape (hard reason + raw harness)", () => {
    for (const reason of [
      TranscriptSkipReason.TooLarge,
      TranscriptSkipReason.SourceGone,
      TranscriptSkipReason.RetriesExhausted,
    ]) {
      for (const sourceHarness of ["claude", "codex", "opencode"]) {
        const parsed = transcriptSkipRequestSchema.safeParse({
          ...IDENTITY,
          sourceHarness,
          reason,
        });
        expect(parsed.success).toBe(true);
      }
    }
  });

  it("reports the rejected pairing against the `reason` field", () => {
    const parsed = transcriptSkipRequestSchema.safeParse({
      ...IDENTITY,
      sourceHarness: "claude",
      reason: TranscriptSkipReason.MaterializedSourceUnavailable,
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.path).toEqual(["reason"]);
    }
  });
});

describe("transcriptCompleteRequestSchema", () => {
  const base = {
    computeTargetId: "11111111-1111-7111-8111-111111111111",
    externalSessionId: "session-1",
    fileKey: "main",
    planEndOffset: 0,
    sha256: "a".repeat(64),
    crc64nvme: "checksum",
  };

  it("accepts a fullPut completion with no uploadId", () => {
    expect(
      transcriptCompleteRequestSchema.safeParse({
        ...base,
        mode: "fullPut",
      }).success
    ).toBe(true);
  });

  it("accepts a multipart completion that carries an uploadId", () => {
    expect(
      transcriptCompleteRequestSchema.safeParse({
        ...base,
        mode: "multipart",
        uploadId: "upload-1",
      }).success
    ).toBe(true);
  });

  it("rejects a multipart completion missing its uploadId, against the `uploadId` field", () => {
    const parsed = transcriptCompleteRequestSchema.safeParse({
      ...base,
      mode: "multipart",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.path).toEqual(["uploadId"]);
    }
  });
});

describe("asTranscriptForbiddenCode", () => {
  it("resolves a known forbidden code to its typed member", () => {
    expect(asTranscriptForbiddenCode(TranscriptForbiddenCode.NotOwned)).toBe(
      TranscriptForbiddenCode.NotOwned
    );
  });

  it.each([null, undefined, "", "future_forbidden_code"])(
    "folds %j to undefined, the same bare-403 path as absence",
    (value) => {
      expect(asTranscriptForbiddenCode(value)).toBeUndefined();
    }
  );
});

describe("ISS-14763 transcriptSkipResponseSchema carries where an uploaded archive ends", () => {
  it("PLN-2317 AC-3 parses the offset an uploaded answer carries", () => {
    const parsed = transcriptSkipResponseSchema.parse({
      status: TranscriptUploadStatus.Uploaded,
      permanentFailureReason: null,
      sessionDetailId: "art-1",
      syncedByteOffset: 4096,
    });
    expect(parsed.syncedByteOffset).toBe(4096);
  });

  it("PLN-2317 AC-6 parses an answer from a server that predates the offset, leaving it absent", () => {
    const parsed = transcriptSkipResponseSchema.parse({
      status: TranscriptUploadStatus.Uploaded,
      permanentFailureReason: null,
      sessionDetailId: "art-1",
    });
    expect(parsed).not.toHaveProperty("syncedByteOffset");
  });

  it("PLN-2317 AC-3 parses the archive sha256 an uploaded answer carries", () => {
    const parsed = transcriptSkipResponseSchema.parse({
      status: TranscriptUploadStatus.Uploaded,
      permanentFailureReason: null,
      sessionDetailId: "art-1",
      syncedByteOffset: 4096,
      rawSha256: "b".repeat(64),
    });
    expect(parsed.rawSha256).toBe("b".repeat(64));
  });

  it("PLN-2317 AC-6 parses an answer from a server that predates the archive sha256, leaving it absent", () => {
    const parsed = transcriptSkipResponseSchema.parse({
      status: TranscriptUploadStatus.Uploaded,
      permanentFailureReason: null,
      sessionDetailId: "art-1",
      syncedByteOffset: 4096,
    });
    expect(parsed).not.toHaveProperty("rawSha256");
  });
});
