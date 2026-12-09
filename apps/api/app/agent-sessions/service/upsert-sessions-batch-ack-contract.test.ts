import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
  buildBatch,
  buildPayload,
  buildRowLevelAckPayload,
  buildSession,
} from "@/__tests__/support/agent-sessions/upsert-sessions-batch.test-fixtures";
import { HeldRevisionRequiresRowLevelAckError } from "@/lib/desktop-agent-sessions-errors";
import { EmissionRollupCause } from "@/lib/observability/fixed-window-emission-throttle";
import { legacyAckContractThrottle } from "./row-level-ack-contract-telemetry";
import { SessionSyncMetric } from "./session-sync-metrics";
import { upsertSessionsBatch } from "./upsert-sessions-batch";
import {
  SessionGateHoldReason,
  WireDataRevisionSkipReason,
} from "./wire-data-revision";

const ORGANIZATION_ID = "org-batch-ack-1";
const CONTEXT = {
  organizationId: ORGANIZATION_ID,
  userId: "user-batch-ack-1",
  computeTargetId: "target-batch-ack-1",
};

beforeEach(() => {
  vi.clearAllMocks();
  legacyAckContractThrottle.clear();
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
  mocks.upsertSessionSlice.mockImplementation(
    (_tx: unknown, _input: { session: { externalSessionId: string } }) => ({
      persisted: true,
      observedRepositoryFullNames: [],
      indexKeyProjections: 0,
    })
  );
  mocks.recordObservedRepositories.mockResolvedValue(undefined);
});

describe("upsertSessionsBatch — held-revision handling (ISS-8271)", () => {
  it("aggregates held slices into ONE emission per reason carrying the batch count", async () => {
    mocks.upsertSessionSlice.mockImplementation(() => ({
      persisted: false,
      observedRepositoryFullNames: [],
      indexKeyProjections: 0,
      heldRevisionReason: WireDataRevisionSkipReason.RevisionPending,
    }));

    await expect(
      upsertSessionsBatch(CONTEXT, buildRowLevelAckPayload(3))
    ).resolves.toEqual({ persistedSessionIds: [] });

    const heldEmissions = mocks.emitTelemetryMetric.mock.calls
      .map((call) => call[0] as Record<string, unknown>)
      .filter(
        (metric) => metric.metric === SessionSyncMetric.SentinelRevisionHeld
      );
    expect(heldEmissions).toEqual([
      expect.objectContaining({
        reason: WireDataRevisionSkipReason.RevisionPending,
        count: 3,
      }),
    ]);
  });

  it("carries the gate's sequence_assembling reason into that same emission", async () => {
    mocks.upsertSessionSlice.mockImplementation(() => ({
      persisted: false,
      observedRepositoryFullNames: [],
      indexKeyProjections: 0,
      heldRevisionReason: SessionGateHoldReason.SequenceAssembling,
    }));

    await expect(
      upsertSessionsBatch(CONTEXT, buildRowLevelAckPayload(2))
    ).resolves.toEqual({ persistedSessionIds: [] });

    const heldEmissions = mocks.emitTelemetryMetric.mock.calls
      .map((call) => call[0] as Record<string, unknown>)
      .filter(
        (metric) => metric.metric === SessionSyncMetric.SentinelRevisionHeld
      );
    expect(heldEmissions).toEqual([
      expect.objectContaining({
        reason: SessionGateHoldReason.SequenceAssembling,
        count: 2,
      }),
    ]);
  });

  it("emits nothing when no slice was held", async () => {
    await upsertSessionsBatch(CONTEXT, buildRowLevelAckPayload(2));
    expect(mocks.emitTelemetryMetric).not.toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.SentinelRevisionHeld,
      })
    );
  });

  it("rejects a batch that cannot express a hold before any slice commits", async () => {
    const payload = buildBatch([
      buildSession({ externalSessionId: "ext-0" }),
      buildSession({ externalSessionId: "ext-1", dataRevision: -1 }),
    ]);

    await expect(upsertSessionsBatch(CONTEXT, payload)).rejects.toBeInstanceOf(
      HeldRevisionRequiresRowLevelAckError
    );
    expect(mocks.upsertSessionSlice).not.toHaveBeenCalled();
    expect(mocks.emitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.RowLevelAckNotRequested,
      })
    );
  });

  it("keeps the hold (no rejection) for an opted-in batch carrying a sentinel", async () => {
    const payload = buildBatch(
      [buildSession({ externalSessionId: "ext-0", dataRevision: -1 })],
      { wantsAcceptedSessionIds: true }
    );

    await expect(upsertSessionsBatch(CONTEXT, payload)).resolves.toBeTruthy();
    expect(mocks.upsertSessionSlice).toHaveBeenCalledTimes(1);
  });
});

describe("upsertSessionsBatch — legacy ack-contract counter", () => {
  it("counts a request that arrived without wantsAcceptedSessionIds", async () => {
    await upsertSessionsBatch(CONTEXT, buildPayload(3));

    const legacyShapeEmissions = mocks.emitTelemetryMetric.mock.calls
      .map((call) => call[0])
      .filter(
        (arg) => arg?.metric === SessionSyncMetric.RowLevelAckNotRequested
      );
    expect(legacyShapeEmissions).toEqual([
      {
        metric: SessionSyncMetric.RowLevelAckNotRequested,
        organizationId: ORGANIZATION_ID,
        computeTargetId: CONTEXT.computeTargetId,
        count: 1,
        sessionCount: 3,
      },
    ]);
  });

  it("counts nothing when the request opted into the row-level ack", async () => {
    await upsertSessionsBatch(CONTEXT, buildRowLevelAckPayload(3));

    expect(mocks.emitTelemetryMetric).not.toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.RowLevelAckNotRequested,
      })
    );
  });
});

describe("upsertSessionsBatch — legacy ack-contract emission bound", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function legacyEmissions() {
    return mocks.emitTelemetryMetric.mock.calls
      .map((call) => call[0])
      .filter(
        (arg) => arg?.metric === SessionSyncMetric.RowLevelAckNotRequested
      );
  }

  async function syncLegacyBatch(
    context: typeof CONTEXT,
    sessionCount: number
  ) {
    await upsertSessionsBatch(context, buildPayload(sessionCount));
  }

  it("emits once for a target however fast it re-syncs inside one window", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-16T00:00:00.000Z"));

    await syncLegacyBatch(CONTEXT, 3);
    vi.setSystemTime(new Date("2026-09-16T00:00:05.000Z"));
    await syncLegacyBatch(CONTEXT, 3);
    vi.setSystemTime(new Date("2026-09-16T00:00:10.000Z"));
    await syncLegacyBatch(CONTEXT, 3);

    expect(legacyEmissions()).toEqual([
      {
        metric: SessionSyncMetric.RowLevelAckNotRequested,
        organizationId: ORGANIZATION_ID,
        computeTargetId: CONTEXT.computeTargetId,
        count: 1,
        sessionCount: 3,
      },
    ]);
  });

  it("folds the suppressed re-syncs into an aggregated rollup at the next window", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-16T00:00:00.000Z"));

    await syncLegacyBatch(CONTEXT, 3);
    vi.setSystemTime(new Date("2026-09-16T00:00:05.000Z"));
    await syncLegacyBatch(CONTEXT, 3);
    vi.setSystemTime(new Date("2026-09-16T00:00:10.000Z"));
    await syncLegacyBatch(CONTEXT, 3);

    vi.setSystemTime(new Date("2026-09-16T00:01:30.000Z"));
    await syncLegacyBatch(CONTEXT, 7);

    expect(legacyEmissions()).toEqual([
      {
        metric: SessionSyncMetric.RowLevelAckNotRequested,
        organizationId: ORGANIZATION_ID,
        computeTargetId: CONTEXT.computeTargetId,
        count: 1,
        sessionCount: 3,
      },
      {
        metric: SessionSyncMetric.RowLevelAckNotRequested,
        organizationId: ORGANIZATION_ID,
        computeTargetId: CONTEXT.computeTargetId,
        occurrences: 2,
        aggregated: true,
        flushedBy: EmissionRollupCause.Window,
      },
      {
        metric: SessionSyncMetric.RowLevelAckNotRequested,
        organizationId: ORGANIZATION_ID,
        computeTargetId: CONTEXT.computeTargetId,
        count: 1,
        sessionCount: 7,
      },
    ]);
  });

  it("windows per compute target, so counting first occurrences is the distinct-target reading", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-16T00:00:00.000Z"));
    const secondTarget = { ...CONTEXT, computeTargetId: "target-batch-ack-2" };

    await syncLegacyBatch(CONTEXT, 1);
    await syncLegacyBatch(CONTEXT, 1);
    await syncLegacyBatch(secondTarget, 1);
    await syncLegacyBatch(secondTarget, 1);

    const firstOccurrences = legacyEmissions().filter(
      (emission) => emission.aggregated !== true
    );
    expect(
      firstOccurrences.map((emission) => emission.computeTargetId)
    ).toEqual([CONTEXT.computeTargetId, secondTarget.computeTargetId]);
  });
});
