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

import { SessionSyncMetric } from "./session-sync-metrics";
import { upsertSessionsBatch } from "./upsert-sessions-batch";
import { MAX_DROPPED_USAGE_KEYS_PER_SYNC_REQUEST } from "./upsert-sessions-batch-drop-tallies";

const ORGANIZATION_ID = "org-batch-usage-drops";
const CONTEXT = {
  organizationId: ORGANIZATION_ID,
  userId: "user-batch-usage-drops",
  computeTargetId: "target-batch-usage-drops",
};

function buildPayload(sessionCount: number) {
  return {
    sessions: Array.from({ length: sessionCount }, (_, index) => ({
      externalSessionId: `ext-${index}`,
    })),
    wantsAcceptedSessionIds: true,
  };
}

function dropPerSlice(componentKeys: readonly string[]) {
  mocks.upsertSessionSlice.mockImplementation(() => ({
    persisted: true,
    observedRepositoryFullNames: [],
    indexKeyProjections: 0,
    droppedOverflowUsageBuckets: [...componentKeys],
  }));
}

function dropEmissions() {
  return mocks.emitTelemetryMetric.mock.calls
    .map(([arg]) => arg)
    .filter(
      (arg) => arg?.metric === SessionSyncMetric.UsageCountOverflowDropped
    );
}

function dropWarnings() {
  return mocks.logWarn.mock.calls.filter(
    ([message]) =>
      message === "Dropped component usage buckets that overflowed int4"
  );
}

beforeEach(() => {
  vi.clearAllMocks();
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

describe("upsertSessionsBatch — dropped usage buckets are reported once (ISS-8330)", () => {
  it("emits ONE metric and ONE warn for the whole batch, carrying its total", async () => {
    dropPerSlice(["deploy", "review"]);

    await upsertSessionsBatch(CONTEXT, buildPayload(4) as never);

    expect(dropEmissions()).toEqual([
      {
        metric: SessionSyncMetric.UsageCountOverflowDropped,
        organizationId: ORGANIZATION_ID,
        computeTargetId: CONTEXT.computeTargetId,
        count: 8,
      },
    ]);
    expect(dropWarnings()).toHaveLength(1);
  });

  it("names the distinct component buckets that were dropped", async () => {
    dropPerSlice(["deploy", "deploy"]);

    await upsertSessionsBatch(CONTEXT, buildPayload(4) as never);

    expect(dropWarnings()[0][1]).toEqual(
      expect.objectContaining({
        componentKeys: ["deploy"],
        computeTargetId: CONTEXT.computeTargetId,
        organizationId: ORGANIZATION_ID,
        droppedCount: 8,
      })
    );
  });

  it("caps the NAMES it logs without understating the count", async () => {
    const overCap = MAX_DROPPED_USAGE_KEYS_PER_SYNC_REQUEST + 5;
    dropPerSlice(
      Array.from({ length: overCap }, (_, index) => `component-${index}`)
    );

    await upsertSessionsBatch(CONTEXT, buildPayload(1) as never);

    expect(dropWarnings()[0][1].componentKeys).toHaveLength(
      MAX_DROPPED_USAGE_KEYS_PER_SYNC_REQUEST
    );
    expect(dropEmissions()[0].count).toBe(overCap);
  });

  it("stays silent when nothing was dropped, so the count cannot measure traffic", async () => {
    dropPerSlice([]);

    await upsertSessionsBatch(CONTEXT, buildPayload(3) as never);

    expect(dropEmissions()).toEqual([]);
    expect(dropWarnings()).toEqual([]);
  });

  it("still reports what a partially-failed batch already dropped", async () => {
    mocks.upsertSessionSlice.mockImplementation(
      (_tx: unknown, input: { session: { externalSessionId: string } }) => {
        if (input.session.externalSessionId === "ext-2") {
          throw new Error("slice exploded");
        }
        return {
          persisted: true,
          observedRepositoryFullNames: [],
          indexKeyProjections: 0,
          droppedOverflowUsageBuckets: ["deploy"],
        };
      }
    );

    await upsertSessionsBatch(CONTEXT, buildPayload(3) as never);

    expect(dropEmissions()).toEqual([
      expect.objectContaining({
        metric: SessionSyncMetric.UsageCountOverflowDropped,
        count: 2,
      }),
    ]);
  });

  it("treats an outcome that omits the field as nothing dropped", async () => {
    mocks.upsertSessionSlice.mockImplementation(() => ({
      persisted: true,
      observedRepositoryFullNames: [],
      indexKeyProjections: 0,
    }));

    await upsertSessionsBatch(CONTEXT, buildPayload(2) as never);

    expect(dropEmissions()).toEqual([]);
  });
});
