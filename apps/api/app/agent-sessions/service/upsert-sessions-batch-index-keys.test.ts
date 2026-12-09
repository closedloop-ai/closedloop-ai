import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(
    vi.fn((fn: (db: unknown) => unknown) => fn({})),
    { tx: vi.fn() }
  ),
  emitTelemetryMetric: vi.fn(),
  logError: vi.fn(),
  logWarn: vi.fn(),
  recordObservedRepositories: vi.fn(),
  upsertSessionSlice: vi.fn(),
  stampIngestSyncWatermark: vi.fn(),
  stampIngestWatermarkAfterFailedBatch: vi.fn(),
}));

vi.mock("./attribution/project-committed-allocations", () => ({
  projectCommittedAllocations: vi.fn(),
}));
vi.mock("@repo/database", () => ({ withDb: mocks.withDb }));
vi.mock("@repo/observability/log", () => ({
  log: { error: mocks.logError, warn: mocks.logWarn },
}));
vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: mocks.emitTelemetryMetric,
}));
vi.mock("@/lib/github/observed-repository-store", () => ({
  recordObservedRepositories: mocks.recordObservedRepositories,
}));
vi.mock("./upsert-session-slice", () => ({
  upsertSessionSlice: mocks.upsertSessionSlice,
}));
vi.mock("./ingest-sync-stamp", () => ({
  stampIngestSyncWatermark: mocks.stampIngestSyncWatermark,
  stampIngestWatermarkAfterFailedBatch:
    mocks.stampIngestWatermarkAfterFailedBatch,
}));
vi.mock("./artifact-links/slug-links", () => ({
  resolveArtifactSlugMap: vi.fn().mockResolvedValue(new Map()),
}));
vi.mock("@/app/settings/frustration-setting-service", () => ({
  frustrationSettingService: { isFrustrationEnabled: async () => false },
}));

import {
  buildPayload,
  buildRowLevelAckPayload,
} from "@/__tests__/support/agent-sessions/upsert-sessions-batch.test-fixtures";
import { INDEX_KEY_PROJECTED_METRIC } from "@/lib/index-key-projection";
import { sessionBatchIndexKeyProjectionGate } from "./session-batch-index-key-telemetry";
import { upsertSessionsBatch } from "./upsert-sessions-batch";

const ORGANIZATION_ID = "org-batch-index-keys";
const CONTEXT = {
  organizationId: ORGANIZATION_ID,
  userId: "user-batch-index-keys",
  computeTargetId: "target-batch-index-keys",
};

beforeEach(() => {
  vi.clearAllMocks();
  sessionBatchIndexKeyProjectionGate.clear();
  mocks.withDb.mockImplementation((fn: (db: unknown) => unknown) =>
    fn({
      computeTarget: {
        findFirst: async () => ({ id: CONTEXT.computeTargetId }),
      },
    })
  );
  mocks.withDb.tx.mockImplementation((fn: (tx: unknown) => unknown) =>
    fn({ $executeRaw: async () => 0 })
  );
  mocks.recordObservedRepositories.mockResolvedValue(undefined);
});

describe("upsertSessionsBatch — projected index keys are reported (ISS-8069)", () => {
  function projectIndexKeysPerSlice(count: number) {
    mocks.upsertSessionSlice.mockImplementation(
      (_tx: unknown, _input: { session: { externalSessionId: string } }) => ({
        persisted: true,
        observedRepositoryFullNames: [],
        indexKeyProjections: count,
      })
    );
  }

  function indexKeyEmissions() {
    return mocks.emitTelemetryMetric.mock.calls
      .map(([arg]) => arg)
      .filter((arg) => arg?.metric === INDEX_KEY_PROJECTED_METRIC);
  }

  it("emits ONE batch-level event carrying the batch's total, not one per session", async () => {
    projectIndexKeysPerSlice(2);

    await upsertSessionsBatch(CONTEXT, buildPayload(3));

    expect(indexKeyEmissions()).toEqual([
      {
        metric: INDEX_KEY_PROJECTED_METRIC,
        organizationId: ORGANIZATION_ID,
        computeTargetId: CONTEXT.computeTargetId,
        count: 6,
      },
    ]);
  });

  it("stays silent when nothing was projected, so the count cannot measure traffic", async () => {
    projectIndexKeysPerSlice(0);

    await upsertSessionsBatch(CONTEXT, buildPayload(3));

    expect(indexKeyEmissions()).toEqual([]);
  });

  it("still reports the keys a partially-failed batch already projected", async () => {
    mocks.upsertSessionSlice.mockImplementation(
      (_tx: unknown, input: { session: { externalSessionId: string } }) => {
        if (input.session.externalSessionId === "ext-2") {
          throw new Error("slice exploded");
        }
        return {
          persisted: true,
          observedRepositoryFullNames: [],
          indexKeyProjections: 1,
        };
      }
    );

    await upsertSessionsBatch(CONTEXT, buildRowLevelAckPayload(3));

    expect(indexKeyEmissions()).toEqual([
      expect.objectContaining({
        metric: INDEX_KEY_PROJECTED_METRIC,
        count: 2,
      }),
    ]);
  });

  it("suppresses the replay of the same (org, compute target) inside the window", async () => {
    projectIndexKeysPerSlice(2);

    await upsertSessionsBatch(CONTEXT, buildPayload(3));
    await upsertSessionsBatch(CONTEXT, buildPayload(3));
    await upsertSessionsBatch(CONTEXT, buildPayload(3));

    expect(indexKeyEmissions()).toHaveLength(1);
  });

  it("never suppresses a first occurrence from another tenant", async () => {
    projectIndexKeysPerSlice(2);

    await upsertSessionsBatch(CONTEXT, buildPayload(3));
    await upsertSessionsBatch(
      { ...CONTEXT, organizationId: `${ORGANIZATION_ID}-other` },
      buildPayload(3)
    );

    expect(indexKeyEmissions()).toHaveLength(2);
  });
});
