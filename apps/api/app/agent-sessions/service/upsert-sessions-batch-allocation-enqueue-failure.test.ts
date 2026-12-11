import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(
    vi.fn((fn: (db: unknown) => unknown) => fn({})),
    { tx: vi.fn() }
  ),
  upsertSessionSlice: vi.fn(),
  reportStrippedTilings: vi.fn(),
  reportDegradedMetadata: vi.fn(),
  logWarn: vi.fn(),
}));

vi.mock("@repo/database", () => ({ withDb: mocks.withDb }));
vi.mock("@repo/observability/log", () => ({
  log: { error: vi.fn(), warn: mocks.logWarn },
}));
vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: vi.fn(),
}));
vi.mock("@/lib/github/observed-repository-store", () => ({
  recordObservedRepositories: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./upsert-session-slice", () => ({
  upsertSessionSlice: mocks.upsertSessionSlice,
}));
vi.mock("./activity-tiling-strip", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./activity-tiling-strip")>()),
  reportStrippedTilings: mocks.reportStrippedTilings,
}));
vi.mock("./degraded-metadata-merge", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./degraded-metadata-merge")>()),
  reportDegradedMetadata: mocks.reportDegradedMetadata,
}));
vi.mock("./ingest-sync-stamp", () => ({
  stampIngestSyncWatermark: vi.fn(),
  stampIngestWatermarkAfterFailedBatch: vi.fn(),
}));
vi.mock("./artifact-links/slug-links", () => ({
  resolveArtifactSlugMap: vi.fn().mockResolvedValue(new Map()),
}));
vi.mock("@/app/settings/frustration-setting-service", () => ({
  frustrationSettingService: { isFrustrationEnabled: async () => false },
}));

import {
  legacyPayload,
  rowLevelAckPayload,
} from "@/__tests__/support/agent-sessions/upsert-sessions-batch.test-fixtures";
import {
  SESSION_ALLOCATION_INVALIDATION_FAILED_EVENT,
  setAllocationInvalidationEnqueuer,
  withSessionAllocationInvalidation,
} from "./attribution/allocation-invalidation-sink";
import { upsertSessionsBatch } from "./upsert-sessions-batch";

const CONTEXT = {
  organizationId: "org-alloc-1",
  userId: "user-alloc-1",
  computeTargetId: "target-alloc-1",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.withDb.mockImplementation((fn: (db: unknown) => unknown) =>
    fn({ computeTarget: { findFirst: async () => ({ id: "target-alloc-1" }) } })
  );
  mocks.withDb.tx.mockImplementation((fn: (tx: unknown) => unknown) =>
    fn({ $executeRaw: async () => 0 })
  );
  mocks.upsertSessionSlice.mockImplementation(
    (_tx: unknown, input: { session: { externalSessionId: string } }) => ({
      persisted: true,
      observedRepositoryFullNames: [],
      indexKeyProjections: 0,
      allocationProjectionSessionId: `artifact-${input.session.externalSessionId}`,
    })
  );
  setAllocationInvalidationEnqueuer(() =>
    Promise.reject(new Error("queue unavailable"))
  );
});

describe("upsertSessionsBatch when its allocation enqueue fails", () => {
  it("fails a batch that succeeded with the enqueue's error, after the reports behind it ran", async () => {
    await expect(
      withSessionAllocationInvalidation(() =>
        upsertSessionsBatch(CONTEXT, rowLevelAckPayload(["ext-0"]))
      )
    ).rejects.toThrow("queue unavailable");

    expect(mocks.reportStrippedTilings).toHaveBeenCalledOnce();
    expect(mocks.reportDegradedMetadata).toHaveBeenCalledOnce();
  });

  it("keeps the error of a batch that already threw, reports, and logs the enqueue's failure", async () => {
    mocks.upsertSessionSlice.mockImplementationOnce(() => ({
      persisted: true,
      observedRepositoryFullNames: [],
      indexKeyProjections: 0,
      allocationProjectionSessionId: "artifact-ext-0",
    }));
    mocks.upsertSessionSlice.mockImplementationOnce(() => {
      throw new Error("slice failed");
    });

    await expect(
      withSessionAllocationInvalidation(() =>
        upsertSessionsBatch(CONTEXT, legacyPayload(["ext-0", "ext-1"]))
      )
    ).rejects.toThrow("slice failed");

    expect(mocks.reportStrippedTilings).toHaveBeenCalledOnce();
    expect(mocks.reportDegradedMetadata).toHaveBeenCalledOnce();
    expect(mocks.logWarn).toHaveBeenCalledWith(
      SESSION_ALLOCATION_INVALIDATION_FAILED_EVENT,
      expect.objectContaining({
        organizationId: CONTEXT.organizationId,
        sessionCount: 1,
        error: "queue unavailable",
      })
    );
  });
});
