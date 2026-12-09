import type { TranscriptSkipRequest } from "@repo/api/src/types/desktop-transcripts";
import { TranscriptUploadStatus } from "@repo/api/src/types/desktop-transcripts";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const db = {
    sessionTranscript: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
      update: vi.fn(),
    },
    sessionDetail: { findUnique: vi.fn() },
    $executeRaw: vi.fn(),
  };
  const withDb = Object.assign(
    vi.fn((fn: (client: typeof db) => unknown) => fn(db)),
    { tx: vi.fn((fn: (client: typeof db) => unknown) => fn(db)) }
  );
  const Prisma = {
    sql: (strings: TemplateStringsArray, ..._values: unknown[]) => ({
      text: strings.join(""),
    }),
  };
  return { db, withDb, Prisma, findOwnedDeviceById: vi.fn() };
});

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
  Prisma: mocks.Prisma,
}));
vi.mock("@repo/aws/transcript-storage", () => ({
  createTranscriptMultipartUpload: vi.fn(),
  copyTranscriptPart: vi.fn(),
  presignTranscriptUploadPart: vi.fn(),
  presignTranscriptPutObject: vi.fn(),
  listTranscriptParts: vi.fn(),
  completeTranscriptMultipartUpload: vi.fn(),
  headTranscriptObject: vi.fn(),
  abortTranscriptMultipartUpload: vi.fn(),
}));
vi.mock("@repo/observability/log", () => ({
  log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/app/compute-targets/service", () => ({
  computeTargetsService: { findOwnedDeviceById: mocks.findOwnedDeviceById },
}));

import {
  auth,
  baseDeps,
  CT,
  SID,
  STORED_SHA,
  s3Port,
  transcriptRow,
} from "@/__tests__/support/desktop/transcripts/service.test-fixtures";
import { transcriptSyncService } from "./service";
import { TranscriptSyncErrorReason } from "./transcript-sync-error-reason";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findOwnedDeviceById.mockResolvedValue({ id: CT });
  mocks.db.sessionTranscript.findUnique.mockResolvedValue(null);
  mocks.db.sessionDetail.findUnique.mockResolvedValue(null);
  mocks.db.sessionTranscript.upsert.mockResolvedValue({});
  mocks.db.sessionTranscript.update.mockResolvedValue({});
  mocks.db.$executeRaw.mockResolvedValue(0);
});

describe("transcriptSyncService.markPermanentlySkipped (FEA-3476)", () => {
  function skipRequest(overrides: Partial<TranscriptSkipRequest> = {}) {
    return {
      computeTargetId: CT,
      externalSessionId: SID,
      fileKey: "main" as const,
      sourceHarness: "claude_code",
      reason: TranscriptSkipReason.TooLarge,
      ...overrides,
    };
  }

  it("rejects a non-owned compute target (org scoping)", async () => {
    mocks.findOwnedDeviceById.mockResolvedValue(null);
    const result = await transcriptSyncService.markPermanentlySkipped({
      ...auth,
      request: skipRequest(),
      deps: baseDeps(s3Port()),
    });
    expect(result).toEqual({
      ok: false,
      error: TranscriptSyncErrorReason.Forbidden,
    });
    expect(mocks.db.sessionTranscript.upsert).not.toHaveBeenCalled();
  });

  it("persists the terminal skipped status + reason and clears any pending upload", async () => {
    mocks.db.sessionDetail.findUnique.mockResolvedValue({
      artifactId: "art-1",
    });
    const result = await transcriptSyncService.markPermanentlySkipped({
      ...auth,
      request: skipRequest(),
      deps: baseDeps(s3Port()),
    });
    expect(result).toEqual({
      ok: true,
      value: {
        status: "skipped",
        permanentFailureReason: TranscriptSkipReason.TooLarge,
        sessionDetailId: "art-1",
      },
    });
    const upsertArg = mocks.db.sessionTranscript.upsert.mock.calls[0]?.[0] as {
      create: Record<string, unknown>;
      update: Record<string, unknown>;
    };
    expect(upsertArg.create).toMatchObject({
      uploadStatus: "skipped",
      permanentFailureReason: TranscriptSkipReason.TooLarge,
      pendingUploadId: null,
      pendingUploadStartedAt: null,
    });
    expect(upsertArg.update).toMatchObject({
      uploadStatus: "skipped",
      permanentFailureReason: TranscriptSkipReason.TooLarge,
      pendingUploadId: null,
      pendingUploadStartedAt: null,
    });
  });

  it("persists the retries_exhausted reason end-to-end (ISS-4621)", async () => {
    mocks.db.sessionDetail.findUnique.mockResolvedValue({
      artifactId: "art-1",
    });
    const result = await transcriptSyncService.markPermanentlySkipped({
      ...auth,
      request: skipRequest({ reason: TranscriptSkipReason.RetriesExhausted }),
      deps: baseDeps(s3Port()),
    });
    expect(result).toEqual({
      ok: true,
      value: {
        status: "skipped",
        permanentFailureReason: TranscriptSkipReason.RetriesExhausted,
        sessionDetailId: "art-1",
      },
    });
    const upsertArg = mocks.db.sessionTranscript.upsert.mock.calls[0]?.[0] as {
      create: Record<string, unknown>;
      update: Record<string, unknown>;
    };
    expect(upsertArg.create).toMatchObject({
      uploadStatus: "skipped",
      permanentFailureReason: TranscriptSkipReason.RetriesExhausted,
    });
    expect(upsertArg.update).toMatchObject({
      uploadStatus: "skipped",
      permanentFailureReason: TranscriptSkipReason.RetriesExhausted,
    });
  });

  it("is a NO-OP when a verified upload already exists (a good archive is never masked)", async () => {
    mocks.db.sessionTranscript.findUnique.mockResolvedValue(
      transcriptRow({
        uploadStatus: TranscriptUploadStatus.Uploaded,
        rawSha256: STORED_SHA,
        sessionDetailId: "art-1",
        syncedByteOffset: 4096n,
      })
    );
    const result = await transcriptSyncService.markPermanentlySkipped({
      ...auth,
      request: skipRequest(),
      deps: baseDeps(s3Port()),
    });
    expect(result).toEqual({
      ok: true,
      value: {
        status: TranscriptUploadStatus.Uploaded,
        permanentFailureReason: TranscriptSkipReason.TooLarge,
        sessionDetailId: "art-1",
        // ISS-14763: where the verified archive ends, and which content it holds.
        syncedByteOffset: 4096,
        rawSha256: STORED_SHA,
      },
    });
    expect(mocks.db.sessionTranscript.upsert).not.toHaveBeenCalled();
  });

  it("PLN-2317 AC-6 omits the archive sha256 on an uploaded answer when the row recorded none", async () => {
    mocks.db.sessionTranscript.findUnique.mockResolvedValue(
      transcriptRow({
        uploadStatus: TranscriptUploadStatus.Uploaded,
        rawSha256: null,
        sessionDetailId: "art-1",
        syncedByteOffset: 4096n,
      })
    );
    const result = await transcriptSyncService.markPermanentlySkipped({
      ...auth,
      request: skipRequest(),
      deps: baseDeps(s3Port()),
    });
    expect(result.ok && result.value).toEqual({
      status: TranscriptUploadStatus.Uploaded,
      permanentFailureReason: TranscriptSkipReason.TooLarge,
      sessionDetailId: "art-1",
      syncedByteOffset: 4096,
    });
  });

  it("is idempotent on an already-skipped row (re-send just refreshes the reason)", async () => {
    mocks.db.sessionTranscript.findUnique.mockResolvedValue(
      transcriptRow({
        uploadStatus: "skipped",
        permanentFailureReason: TranscriptSkipReason.TooLarge,
        sessionDetailId: "art-1",
      })
    );
    const result = await transcriptSyncService.markPermanentlySkipped({
      ...auth,
      request: skipRequest(),
      deps: baseDeps(s3Port()),
    });
    expect(result).toEqual({
      ok: true,
      value: {
        status: "skipped",
        permanentFailureReason: TranscriptSkipReason.TooLarge,
        sessionDetailId: "art-1",
      },
    });
    expect(mocks.db.sessionTranscript.upsert).toHaveBeenCalledTimes(1);
  });

  describe("ISS-4820: hard-reason precedence", () => {
    function recoverableRequest() {
      return skipRequest({
        sourceHarness: "opencode",
        reason: TranscriptSkipReason.MaterializedSourceUnavailable,
      });
    }

    it("does NOT let a late recoverable reason overwrite an existing HARD reason", async () => {
      mocks.db.sessionTranscript.findUnique.mockResolvedValue(
        transcriptRow({
          uploadStatus: TranscriptUploadStatus.Skipped,
          permanentFailureReason: TranscriptSkipReason.TooLarge,
          sessionDetailId: "art-1",
        })
      );

      const result = await transcriptSyncService.markPermanentlySkipped({
        ...auth,
        request: recoverableRequest(),
        deps: baseDeps(s3Port()),
      });

      const [call] = mocks.db.sessionTranscript.upsert.mock.calls;
      expect(call[0].update.permanentFailureReason).toBe(
        TranscriptSkipReason.TooLarge
      );
      expect(result).toEqual({
        ok: true,
        value: {
          status: TranscriptUploadStatus.Skipped,
          permanentFailureReason: TranscriptSkipReason.TooLarge,
          sessionDetailId: "art-1",
        },
      });
    });

    it("DOES let a hard reason upgrade an existing recoverable one (the correct settle direction)", async () => {
      mocks.db.sessionTranscript.findUnique.mockResolvedValue(
        transcriptRow({
          uploadStatus: TranscriptUploadStatus.Skipped,
          permanentFailureReason:
            TranscriptSkipReason.MaterializedSourceUnavailable,
          sessionDetailId: "art-1",
        })
      );

      const result = await transcriptSyncService.markPermanentlySkipped({
        ...auth,
        request: skipRequest({ reason: TranscriptSkipReason.SourceGone }),
        deps: baseDeps(s3Port()),
      });

      const [call] = mocks.db.sessionTranscript.upsert.mock.calls;
      expect(call[0].update.permanentFailureReason).toBe(
        TranscriptSkipReason.SourceGone
      );
      expect(result).toEqual({
        ok: true,
        value: {
          status: TranscriptUploadStatus.Skipped,
          permanentFailureReason: TranscriptSkipReason.SourceGone,
          sessionDetailId: "art-1",
        },
      });
    });

    it("does NOT let a late environment_unavailable overwrite an existing HARD reason (ISS-9884: ranked weakest, deliberately)", async () => {
      mocks.db.sessionTranscript.findUnique.mockResolvedValue(
        transcriptRow({
          uploadStatus: TranscriptUploadStatus.Skipped,
          permanentFailureReason: TranscriptSkipReason.TooLarge,
          sessionDetailId: "art-1",
        })
      );

      const result = await transcriptSyncService.markPermanentlySkipped({
        ...auth,
        request: skipRequest({
          sourceHarness: "claude",
          reason: TranscriptSkipReason.EnvironmentUnavailable,
        }),
        deps: baseDeps(s3Port()),
      });

      const [call] = mocks.db.sessionTranscript.upsert.mock.calls;
      expect(call[0].update.permanentFailureReason).toBe(
        TranscriptSkipReason.TooLarge
      );
      expect(result).toEqual({
        ok: true,
        value: {
          status: TranscriptUploadStatus.Skipped,
          permanentFailureReason: TranscriptSkipReason.TooLarge,
          sessionDetailId: "art-1",
        },
      });
    });

    it("lets a recoverable reason refresh another recoverable one (no precedence to defend)", async () => {
      mocks.db.sessionTranscript.findUnique.mockResolvedValue(
        transcriptRow({
          uploadStatus: TranscriptUploadStatus.Skipped,
          permanentFailureReason:
            TranscriptSkipReason.MaterializedSourceUnavailable,
          sessionDetailId: "art-1",
        })
      );

      await transcriptSyncService.markPermanentlySkipped({
        ...auth,
        request: recoverableRequest(),
        deps: baseDeps(s3Port()),
      });

      const [call] = mocks.db.sessionTranscript.upsert.mock.calls;
      expect(call[0].update.permanentFailureReason).toBe(
        TranscriptSkipReason.MaterializedSourceUnavailable
      );
    });

    it("does not defend a row that is not already terminally skipped", async () => {
      mocks.db.sessionTranscript.findUnique.mockResolvedValue(
        transcriptRow({
          uploadStatus: TranscriptUploadStatus.Failed,
          permanentFailureReason: TranscriptSkipReason.TooLarge,
          sessionDetailId: "art-1",
        })
      );

      await transcriptSyncService.markPermanentlySkipped({
        ...auth,
        request: recoverableRequest(),
        deps: baseDeps(s3Port()),
      });

      const [call] = mocks.db.sessionTranscript.upsert.mock.calls;
      expect(call[0].update.permanentFailureReason).toBe(
        TranscriptSkipReason.MaterializedSourceUnavailable
      );
    });

    it("PRESERVES an UNKNOWN persisted reason rather than overwriting it (API rolled back behind a newer desktop)", async () => {
      mocks.db.sessionTranscript.findUnique.mockResolvedValue(
        transcriptRow({
          uploadStatus: TranscriptUploadStatus.Skipped,
          permanentFailureReason: "some_future_reason",
          sessionDetailId: "art-1",
        })
      );

      const result = await transcriptSyncService.markPermanentlySkipped({
        ...auth,
        request: recoverableRequest(),
        deps: baseDeps(s3Port()),
      });

      const [call] = mocks.db.sessionTranscript.upsert.mock.calls;
      expect(call[0].update.permanentFailureReason).toBe("some_future_reason");
      expect(result).toEqual({
        ok: true,
        value: {
          status: TranscriptUploadStatus.Skipped,
          permanentFailureReason: null,
          sessionDetailId: "art-1",
        },
      });
    });

    it("still lets the requested reason land when NO reason was recorded at all", async () => {
      mocks.db.sessionTranscript.findUnique.mockResolvedValue(
        transcriptRow({
          uploadStatus: TranscriptUploadStatus.Skipped,
          permanentFailureReason: null,
          sessionDetailId: "art-1",
        })
      );

      const result = await transcriptSyncService.markPermanentlySkipped({
        ...auth,
        request: recoverableRequest(),
        deps: baseDeps(s3Port()),
      });

      const [call] = mocks.db.sessionTranscript.upsert.mock.calls;
      expect(call[0].update.permanentFailureReason).toBe(
        TranscriptSkipReason.MaterializedSourceUnavailable
      );
      expect(result).toEqual({
        ok: true,
        value: {
          status: TranscriptUploadStatus.Skipped,
          permanentFailureReason:
            TranscriptSkipReason.MaterializedSourceUnavailable,
          sessionDetailId: "art-1",
        },
      });
    });
  });
});
