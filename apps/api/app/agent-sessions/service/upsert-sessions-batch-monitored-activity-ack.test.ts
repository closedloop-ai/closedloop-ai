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
  emptyMonitoredActivityOutcomeCounts,
  MonitoredActivityOutcome,
} from "./monitored-session-activity-persistence";
import { SessionSyncMetric } from "./session-sync-metrics";
import { upsertSessionsBatch } from "./upsert-sessions-batch";

const ORGANIZATION_ID = "org-batch-monitored-activity-ack";
const CONTEXT = {
  organizationId: ORGANIZATION_ID,
  userId: "user-batch-monitored-activity-ack",
  computeTargetId: "target-batch-monitored-activity-ack",
};
const OUT_OF_SCOPE_SESSION = "ext-out-of-scope";
const RETRY_OWNED_SESSION = "ext-retry-owned";
const ACKNOWLEDGED_OUTCOME_BY_SESSION = new Map([
  [OUT_OF_SCOPE_SESSION, MonitoredActivityOutcome.TargetRepositoryOutOfScope],
  [RETRY_OWNED_SESSION, MonitoredActivityOutcome.TargetIntentionallyAbsent],
  [
    "ext-repository-unfetchable-a",
    MonitoredActivityOutcome.TargetRepositoryUnfetchable,
  ],
  [
    "ext-repository-unfetchable-b",
    MonitoredActivityOutcome.TargetRepositoryUnfetchable,
  ],
]);
const HELD_SESSIONS_BY_OUTCOME = [
  {
    outcome: MonitoredActivityOutcome.TargetAuthorityConflict,
    externalSessionIds: ["ext-authority-conflict"],
  },
  {
    outcome: MonitoredActivityOutcome.TargetNotMaterialized,
    externalSessionIds: ["ext-not-materialized-a", "ext-not-materialized-b"],
  },
  {
    outcome: MonitoredActivityOutcome.TargetRepositoryIdentityUnknown,
    externalSessionIds: [
      "ext-repository-identity-unknown-a",
      "ext-repository-identity-unknown-b",
      "ext-repository-identity-unknown-c",
    ],
  },
  {
    outcome: MonitoredActivityOutcome.TargetProviderIdentityAmbiguous,
    externalSessionIds: [
      "ext-provider-identity-ambiguous-a",
      "ext-provider-identity-ambiguous-b",
      "ext-provider-identity-ambiguous-c",
      "ext-provider-identity-ambiguous-d",
    ],
  },
] as const;
const HELD_OUTCOME_BY_SESSION = new Map<string, MonitoredActivityOutcome>(
  HELD_SESSIONS_BY_OUTCOME.flatMap(({ outcome, externalSessionIds }) =>
    externalSessionIds.map(
      (externalSessionId) => [externalSessionId, outcome] as const
    )
  )
);
const HELD_SESSION_COUNT = HELD_OUTCOME_BY_SESSION.size;

function sliceOutcome(input: {
  retryRequired: boolean;
  outcome: MonitoredActivityOutcome;
}) {
  return {
    persisted: true,
    retryRequired: input.retryRequired,
    observedRepositoryFullNames: [],
    indexKeyProjections: 0,
    unstorableCounterFields: [],
    monitoredActivityOutcomeCounts: {
      ...emptyMonitoredActivityOutcomeCounts(),
      [input.outcome]: 1,
    },
  };
}

function heldSliceOutcome(outcome: MonitoredActivityOutcome) {
  const held = sliceOutcome({ retryRequired: true, outcome });
  return {
    ...held,
    monitoredActivityOutcomeCounts: {
      ...held.monitoredActivityOutcomeCounts,
      [MonitoredActivityOutcome.TargetRetryRequired]: 1,
    },
  };
}

function holdExpiredSliceOutcome(classified: MonitoredActivityOutcome) {
  const settled = sliceOutcome({ retryRequired: false, outcome: classified });
  return {
    ...settled,
    monitoredActivityOutcomeCounts: {
      ...settled.monitoredActivityOutcomeCounts,
      [MonitoredActivityOutcome.TargetHoldExpired]: 1,
    },
  };
}

function outcomeEmission() {
  return mocks.emitTelemetryMetric.mock.calls
    .map(([arg]) => arg)
    .find(
      (arg) =>
        arg?.metric === SessionSyncMetric.MonitoredActivityOutcomeRecorded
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

describe("upsertSessionsBatch — monitored-activity acknowledgement (ISS-9181)", () => {
  it("acknowledges the out-of-scope session and withholds only the retry-owned one", async () => {
    mocks.upsertSessionSlice.mockImplementation(
      (
        _tx: unknown,
        { session }: { session: { externalSessionId: string } }
      ) =>
        session.externalSessionId === OUT_OF_SCOPE_SESSION
          ? sliceOutcome({
              retryRequired: false,
              outcome: MonitoredActivityOutcome.TargetRepositoryOutOfScope,
            })
          : sliceOutcome({
              retryRequired: true,
              outcome: MonitoredActivityOutcome.TargetRetryRequired,
            })
    );

    const result = await upsertSessionsBatch(CONTEXT, {
      sessions: [
        { externalSessionId: OUT_OF_SCOPE_SESSION },
        { externalSessionId: RETRY_OWNED_SESSION },
      ],
      wantsAcceptedSessionIds: true,
    } as never);

    expect(result.persistedSessionIds).toEqual([OUT_OF_SCOPE_SESSION]);
  });

  it("reports each acknowledged skip on the batch metric under its own field", async () => {
    mocks.upsertSessionSlice.mockImplementation(
      (
        _tx: unknown,
        { session }: { session: { externalSessionId: string } }
      ) => {
        const outcome = ACKNOWLEDGED_OUTCOME_BY_SESSION.get(
          session.externalSessionId
        );
        if (!outcome) {
          throw new Error(
            `No acknowledged skip wired for ${session.externalSessionId}`
          );
        }
        return sliceOutcome({ retryRequired: false, outcome });
      }
    );

    await upsertSessionsBatch(CONTEXT, {
      sessions: [...ACKNOWLEDGED_OUTCOME_BY_SESSION.keys()].map(
        (externalSessionId) => ({ externalSessionId })
      ),
      wantsAcceptedSessionIds: true,
    } as never);

    expect(outcomeEmission()).toMatchObject({
      count: 4,
      targetRepositoryOutOfScopeCount: 1,
      targetIntentionallyAbsentCount: 1,
      targetRepositoryUnfetchableCount: 2,
      targetRetryRequiredCount: 0,
      transportTargetSkippedCount: 0,
    });
  });

  it("reports each held disposition under its own field, under one total", async () => {
    mocks.upsertSessionSlice.mockImplementation(
      (
        _tx: unknown,
        { session }: { session: { externalSessionId: string } }
      ) => {
        const outcome = HELD_OUTCOME_BY_SESSION.get(session.externalSessionId);
        if (!outcome) {
          throw new Error(
            `No held disposition wired for ${session.externalSessionId}`
          );
        }
        return heldSliceOutcome(outcome);
      }
    );

    await upsertSessionsBatch(CONTEXT, {
      sessions: HELD_SESSIONS_BY_OUTCOME.flatMap(({ externalSessionIds }) =>
        externalSessionIds.map((externalSessionId) => ({ externalSessionId }))
      ),
      wantsAcceptedSessionIds: true,
    } as never);

    expect(outcomeEmission()).toMatchObject({
      count: HELD_SESSION_COUNT,
      targetRetryRequiredCount: HELD_SESSION_COUNT,
      targetAuthorityConflictCount: 1,
      targetNotMaterializedCount: 2,
      targetRepositoryIdentityUnknownCount: 3,
      targetProviderIdentityAmbiguousCount: 4,
      targetIntentionallyAbsentCount: 0,
      targetRepositoryUnfetchableCount: 0,
      targetRepositoryOutOfScopeCount: 0,
      transportTargetSkippedCount: 0,
      targetHoldExpiredCount: 0,
    });
  });

  it("ISS-11427: reports and WARNs about a hold the ceiling resolved, and acknowledges it", async () => {
    mocks.upsertSessionSlice.mockResolvedValue(
      holdExpiredSliceOutcome(MonitoredActivityOutcome.TargetNotMaterialized)
    );

    const result = await upsertSessionsBatch(CONTEXT, {
      sessions: [{ externalSessionId: "ext-hold-expired" }],
      wantsAcceptedSessionIds: true,
    } as never);

    expect(result.persistedSessionIds).toEqual(["ext-hold-expired"]);
    expect(outcomeEmission()).toMatchObject({
      count: 1,
      targetHoldExpiredCount: 1,
      targetNotMaterializedCount: 1,
      targetRetryRequiredCount: 0,
    });
    const warned = mocks.logWarn.mock.calls.find(
      ([message]) =>
        message === "Monitored session activity hold reached its ceiling"
    );
    expect(warned?.[1]).toMatchObject({
      computeTargetId: CONTEXT.computeTargetId,
      organizationId: CONTEXT.organizationId,
      holdExpiredCount: 1,
    });
  });
});
