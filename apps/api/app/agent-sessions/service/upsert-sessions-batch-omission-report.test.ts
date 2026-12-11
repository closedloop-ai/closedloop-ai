import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(
    vi.fn((fn: (db: unknown) => unknown) => fn({})),
    { tx: vi.fn() }
  ),
  emitTelemetryMetric: vi.fn(),
  logError: vi.fn(),
  logWarn: vi.fn(),
  logDebug: vi.fn(),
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
  log: { error: mocks.logError, warn: mocks.logWarn, debug: mocks.logDebug },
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
  legacyPayload,
  rowLevelAckPayload,
} from "@/__tests__/support/agent-sessions/upsert-sessions-batch.test-fixtures";
import { activityTilingStrippedThrottle } from "./activity-tiling-strip";
import {
  MAX_SAMPLED_IDENTIFIER_BYTES,
  SAMPLED_IDENTIFIER_TRUNCATION_MARKER,
} from "./sampled-identifier";
import {
  MAX_OMITTED_SESSION_IDS_PER_CAUSE,
  SessionOmissionCause,
} from "./session-omission-report";
import { SessionSyncMetric } from "./session-sync-metrics";
import { upsertSessionsBatch } from "./upsert-sessions-batch";
import {
  SessionGateHoldReason,
  type SessionHoldReason,
  WireDataRevisionSkipReason,
} from "./wire-data-revision";

const ORGANIZATION_ID = "org-omission-1";
const COMPUTE_TARGET_ID = "target-omission-1";
const CONTEXT = {
  organizationId: ORGANIZATION_ID,
  userId: "user-omission-1",
  computeTargetId: COMPUTE_TARGET_ID,
};

const OMISSION_MESSAGE = "Desktop agent sessions withheld from the ack echo";
const FAR_PAST_BUDGET_MS = 999_999;

type SliceBehavior =
  | { kind: "persisted"; observedRepositories?: readonly string[] }
  | { kind: "retryRequired" }
  | { kind: "held"; reason: SessionHoldReason }
  | { kind: "unattributed" }
  | { kind: "threw" };

type OmissionBucket = {
  cause: SessionOmissionCause;
  count: number;
  sessionIds: string[];
  sampleTruncated: boolean;
};

type OmissionEmission = {
  metric: string;
  cause: SessionOmissionCause;
  count: number;
};

type OmissionLogFields = {
  causes: OmissionBucket[];
  computeTargetId: string;
  organizationId: string;
  withheldCount: number;
};

const SLICE_RESULT_BASE = {
  observedRepositoryFullNames: [],
  indexKeyProjections: 0,
};

function sliceResultFor(behavior: Exclude<SliceBehavior, { kind: "threw" }>) {
  if (behavior.kind === "persisted") {
    return {
      ...SLICE_RESULT_BASE,
      persisted: true,
      retryRequired: false,
      observedRepositoryFullNames: [...(behavior.observedRepositories ?? [])],
    };
  }
  if (behavior.kind === "retryRequired") {
    return { ...SLICE_RESULT_BASE, persisted: true, retryRequired: true };
  }
  if (behavior.kind === "held") {
    return {
      ...SLICE_RESULT_BASE,
      persisted: false,
      retryRequired: false,
      heldRevisionReason: behavior.reason,
    };
  }
  return { ...SLICE_RESULT_BASE, persisted: false, retryRequired: false };
}

function driveSlices(behaviors: ReadonlyMap<string, SliceBehavior>): void {
  mocks.upsertSessionSlice.mockImplementation(
    (_tx: unknown, input: { session: { externalSessionId: string } }) => {
      const behavior = behaviors.get(input.session.externalSessionId) ?? {
        kind: "persisted" as const,
      };
      if (behavior.kind === "threw") {
        throw new Error(`poison ${input.session.externalSessionId}`);
      }
      return sliceResultFor(behavior);
    }
  );
}

function scriptedClock(readings: readonly number[]): () => number {
  let index = 0;
  return () => {
    const reading = readings[index];
    if (reading === undefined) {
      throw new Error(`scriptedClock exhausted after ${index} readings`);
    }
    index += 1;
    return reading;
  };
}

function steadyClock(sessionCount: number): () => number {
  return scriptedClock(Array.from({ length: sessionCount + 1 }, () => 0));
}

function omissionEmissions(): OmissionEmission[] {
  return mocks.emitTelemetryMetric.mock.calls
    .map((call) => call[0] as OmissionEmission)
    .filter(
      (metric) => metric.metric === SessionSyncMetric.SessionWithheldFromAck
    );
}

function omissionLogFields(sink: typeof mocks.logWarn): OmissionLogFields[] {
  return sink.mock.calls
    .filter((call) => call[0] === OMISSION_MESSAGE)
    .map((call) => call[1] as OmissionLogFields);
}

function warnFields(): OmissionLogFields[] {
  return omissionLogFields(mocks.logWarn);
}

function debugFields(): OmissionLogFields[] {
  return omissionLogFields(mocks.logDebug);
}

function reportedBuckets(): OmissionBucket[] {
  return [...warnFields(), ...debugFields()].flatMap((fields) => fields.causes);
}

function bucketFor(cause: SessionOmissionCause): OmissionBucket | undefined {
  return reportedBuckets().find((bucket) => bucket.cause === cause);
}

function causesAt(fields: OmissionLogFields): SessionOmissionCause[] {
  return fields.causes.map((bucket) => bucket.cause).sort();
}

function sentinelHeldReasons(): unknown[] {
  return mocks.emitTelemetryMetric.mock.calls
    .map((call) => call[0] as { metric: string; reason?: unknown })
    .filter(
      (metric) => metric.metric === SessionSyncMetric.SentinelRevisionHeld
    )
    .map((metric) => metric.reason);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.logWarn.mockImplementation(() => undefined);
  mocks.logDebug.mockImplementation(() => undefined);
  mocks.emitTelemetryMetric.mockImplementation(() => undefined);
  mocks.stampIngestSyncWatermark.mockResolvedValue(undefined);
  activityTilingStrippedThrottle.clear();
  mocks.withDb.mockImplementation((fn: (db: unknown) => unknown) =>
    fn({
      computeTarget: { findFirst: async () => ({ id: COMPUTE_TARGET_ID }) },
    })
  );
  mocks.withDb.tx.mockImplementation((fn: (tx: unknown) => unknown) =>
    fn({ $executeRaw: async () => 0 })
  );
  driveSlices(new Map());
  mocks.recordObservedRepositories.mockResolvedValue(undefined);
});

const ALL_CAUSES_IDS = [
  "ext-persisted",
  "ext-foreign",
  "ext-held",
  "ext-threw",
  "ext-retry",
  "ext-deferred",
] as const;

function driveAllCauses(): void {
  driveSlices(
    new Map<string, SliceBehavior>([
      [
        "ext-foreign",
        { kind: "held", reason: SessionGateHoldReason.ForeignChunk },
      ],
      [
        "ext-held",
        { kind: "held", reason: WireDataRevisionSkipReason.RevisionPending },
      ],
      ["ext-threw", { kind: "threw" }],
      ["ext-retry", { kind: "retryRequired" }],
    ])
  );
}

const ALL_CAUSES_CLOCK = [0, 1, 2, 3, 4, FAR_PAST_BUDGET_MS];

describe("upsertSessionsBatch — omission report (ISS-8781)", () => {
  it("names every id the echo withheld, under exactly one cause", async () => {
    driveAllCauses();

    const result = await upsertSessionsBatch(
      CONTEXT,
      rowLevelAckPayload(ALL_CAUSES_IDS),
      { readNowMs: scriptedClock(ALL_CAUSES_CLOCK) }
    );

    const withheld = ALL_CAUSES_IDS.filter(
      (id) => !result.persistedSessionIds.includes(id)
    );
    expect(withheld).toHaveLength(5);

    const buckets = reportedBuckets();
    const named = buckets.flatMap((bucket) => bucket.sessionIds);
    expect([...named].sort()).toEqual([...withheld].sort());
    expect(new Set(named).size).toBe(named.length);
    expect(buckets.reduce((sum, bucket) => sum + bucket.count, 0)).toBe(
      withheld.length
    );
    const emissions = omissionEmissions();
    expect(emissions).toHaveLength(buckets.length);
    expect(emissions.reduce((sum, emission) => sum + emission.count, 0)).toBe(
      withheld.length
    );
  });

  it("gives each withheld id its own cause rather than a shared bucket", async () => {
    driveAllCauses();

    await upsertSessionsBatch(CONTEXT, rowLevelAckPayload(ALL_CAUSES_IDS), {
      readNowMs: scriptedClock(ALL_CAUSES_CLOCK),
    });

    const causeById = new Map(
      reportedBuckets().flatMap((bucket) =>
        bucket.sessionIds.map((id) => [id, bucket.cause] as const)
      )
    );
    expect(Object.fromEntries(causeById)).toEqual({
      "ext-foreign": SessionOmissionCause.ForeignChunk,
      "ext-held": SessionOmissionCause.RevisionPending,
      "ext-threw": SessionOmissionCause.SliceThrew,
      "ext-retry": SessionOmissionCause.MonitoredActivityRetryRequired,
      "ext-deferred": SessionOmissionCause.BudgetDeferred,
    });
  });

  it("splits the log by cause, warn and debug each carrying only its own", async () => {
    driveAllCauses();

    await upsertSessionsBatch(CONTEXT, rowLevelAckPayload(ALL_CAUSES_IDS), {
      readNowMs: scriptedClock(ALL_CAUSES_CLOCK),
    });

    const warn = warnFields();
    expect(warn).toHaveLength(1);
    expect(causesAt(warn[0])).toEqual([
      SessionOmissionCause.MonitoredActivityRetryRequired,
      SessionOmissionCause.SliceThrew,
    ]);
    expect(warn[0].withheldCount).toBe(2);
    expect(warn[0].computeTargetId).toBe(COMPUTE_TARGET_ID);
    expect(warn[0].organizationId).toBe(ORGANIZATION_ID);

    const debug = debugFields();
    expect(debug).toHaveLength(1);
    expect(causesAt(debug[0])).toEqual([
      SessionOmissionCause.BudgetDeferred,
      SessionOmissionCause.ForeignChunk,
      SessionOmissionCause.RevisionPending,
    ]);
    expect(debug[0].withheldCount).toBe(3);
  });

  it("emits a scalar count per cause and keeps the ids off the metric", async () => {
    driveAllCauses();

    await upsertSessionsBatch(CONTEXT, rowLevelAckPayload(ALL_CAUSES_IDS), {
      readNowMs: scriptedClock(ALL_CAUSES_CLOCK),
    });

    const emissions = omissionEmissions();
    expect(
      emissions
        .map(({ cause, count }) => ({ cause, count }))
        .sort((left, right) => left.cause.localeCompare(right.cause))
    ).toEqual([
      { cause: SessionOmissionCause.BudgetDeferred, count: 1 },
      { cause: SessionOmissionCause.ForeignChunk, count: 1 },
      { cause: SessionOmissionCause.MonitoredActivityRetryRequired, count: 1 },
      { cause: SessionOmissionCause.RevisionPending, count: 1 },
      { cause: SessionOmissionCause.SliceThrew, count: 1 },
    ]);
    for (const emission of emissions) {
      expect(emission).not.toHaveProperty("causes");
      expect(emission).not.toHaveProperty("sessionIds");
    }
  });

  it("keeps foreign chunks out of the sentinel_revision_held population", async () => {
    driveSlices(
      new Map<string, SliceBehavior>([
        ["ext-0", { kind: "held", reason: SessionGateHoldReason.ForeignChunk }],
        ["ext-1", { kind: "held", reason: SessionGateHoldReason.ForeignChunk }],
      ])
    );

    await upsertSessionsBatch(CONTEXT, rowLevelAckPayload(["ext-0", "ext-1"]), {
      readNowMs: steadyClock(2),
    });

    expect(sentinelHeldReasons()).toEqual([]);
    expect(bucketFor(SessionOmissionCause.ForeignChunk)).toEqual({
      cause: SessionOmissionCause.ForeignChunk,
      count: 2,
      sessionIds: ["ext-0", "ext-1"],
      sampleTruncated: false,
    });
    expect(warnFields()).toEqual([]);
    expect(debugFields()).toHaveLength(1);
  });

  it("reports nothing for a legacy batch, which is acked in full", async () => {
    driveSlices(
      new Map<string, SliceBehavior>([
        ["ext-1", { kind: "held", reason: SessionGateHoldReason.ForeignChunk }],
      ])
    );

    const result = await upsertSessionsBatch(
      CONTEXT,
      legacyPayload(["ext-0", "ext-1"])
    );

    expect(result.persistedSessionIds).toEqual(["ext-0"]);
    expect(omissionEmissions()).toEqual([]);
    expect(warnFields()).toEqual([]);
    expect(debugFields()).toEqual([]);
  });

  it("reports nothing when every attempted slice threw", async () => {
    driveSlices(
      new Map<string, SliceBehavior>([
        ["ext-0", { kind: "threw" }],
        ["ext-1", { kind: "threw" }],
      ])
    );

    await expect(
      upsertSessionsBatch(CONTEXT, rowLevelAckPayload(["ext-0", "ext-1"]), {
        readNowMs: steadyClock(2),
      })
    ).rejects.toThrow("poison ext-0");

    expect(omissionEmissions()).toEqual([]);
    expect(warnFields()).toEqual([]);
    expect(debugFields()).toEqual([]);
  });

  it("reports nothing when the ingest watermark stamp fails", async () => {
    driveSlices(
      new Map<string, SliceBehavior>([["ext-retry", { kind: "retryRequired" }]])
    );
    mocks.stampIngestSyncWatermark.mockRejectedValue(
      new Error("watermark stamp failed")
    );

    await expect(
      upsertSessionsBatch(CONTEXT, rowLevelAckPayload(["ext-0", "ext-retry"]), {
        readNowMs: steadyClock(2),
      })
    ).rejects.toThrow("watermark stamp failed");

    expect(omissionEmissions()).toEqual([]);
    expect(warnFields()).toEqual([]);
    expect(debugFields()).toEqual([]);
  });

  it("finishes the batch when its own observability sinks throw", async () => {
    driveSlices(
      new Map<string, SliceBehavior>([
        ["ext-0", { kind: "persisted", observedRepositories: ["acme/api"] }],
        ["ext-retry", { kind: "retryRequired" }],
        [
          "ext-foreign",
          { kind: "held", reason: SessionGateHoldReason.ForeignChunk },
        ],
      ])
    );
    mocks.logWarn.mockImplementation((message: string) => {
      if (message === OMISSION_MESSAGE) {
        throw new Error("warn sink down");
      }
    });
    mocks.emitTelemetryMetric.mockImplementation(
      (metric: { metric: string; cause?: string }) => {
        if (
          metric.metric === SessionSyncMetric.SessionWithheldFromAck &&
          metric.cause === SessionOmissionCause.MonitoredActivityRetryRequired
        ) {
          throw new Error("metric sink down");
        }
      }
    );

    const result = await upsertSessionsBatch(
      CONTEXT,
      rowLevelAckPayload(["ext-0", "ext-retry", "ext-foreign"]),
      { readNowMs: steadyClock(3) }
    );

    expect(result.persistedSessionIds).toEqual(["ext-0"]);
    expect(mocks.stampIngestSyncWatermark).toHaveBeenCalledTimes(1);
    expect(mocks.recordObservedRepositories).toHaveBeenCalledTimes(1);
    expect(causesAt(debugFields()[0])).toEqual([
      SessionOmissionCause.ForeignChunk,
    ]);
    expect(
      omissionEmissions().map(({ cause, count }) => ({ cause, count }))
    ).toEqual([
      { cause: SessionOmissionCause.MonitoredActivityRetryRequired, count: 1 },
      { cause: SessionOmissionCause.ForeignChunk, count: 1 },
    ]);
    const guardMessage = "Failed to report withheld desktop agent sessions";
    expect(mocks.logError).toHaveBeenCalledWith(
      guardMessage,
      expect.objectContaining({ step: "warn" })
    );
    expect(mocks.logError).toHaveBeenCalledWith(
      guardMessage,
      expect.objectContaining({
        step: SessionOmissionCause.MonitoredActivityRetryRequired,
      })
    );
  });

  it("keeps the retryRequired id named behind a flood of foreign chunks", async () => {
    const foreignChunkIds = Array.from(
      { length: MAX_OMITTED_SESSION_IDS_PER_CAUSE + 5 },
      (_, index) => `ext-fc-${index}`
    );
    const ids = [...foreignChunkIds, "ext-retry"];
    driveSlices(
      new Map<string, SliceBehavior>([
        ...foreignChunkIds.map(
          (id) =>
            [
              id,
              { kind: "held", reason: SessionGateHoldReason.ForeignChunk },
            ] as const
        ),
        ["ext-retry", { kind: "retryRequired" }],
      ])
    );

    await upsertSessionsBatch(CONTEXT, rowLevelAckPayload(ids), {
      readNowMs: steadyClock(ids.length),
    });

    expect(
      bucketFor(SessionOmissionCause.MonitoredActivityRetryRequired)
    ).toEqual({
      cause: SessionOmissionCause.MonitoredActivityRetryRequired,
      count: 1,
      sessionIds: ["ext-retry"],
      sampleTruncated: false,
    });
  });

  it("counts every omission exactly while sampling only the ids", async () => {
    const overCap = MAX_OMITTED_SESSION_IDS_PER_CAUSE + 5;
    const ids = Array.from({ length: overCap }, (_, index) => `ext-${index}`);
    driveSlices(
      new Map<string, SliceBehavior>(
        ids.map(
          (id) =>
            [
              id,
              {
                kind: "held",
                reason: WireDataRevisionSkipReason.RevisionTooNew,
              },
            ] as const
        )
      )
    );

    await upsertSessionsBatch(CONTEXT, rowLevelAckPayload(ids), {
      readNowMs: steadyClock(overCap),
    });

    const bucket = bucketFor(SessionOmissionCause.RevisionTooNew);
    expect(bucket?.count).toBe(overCap);
    expect(omissionEmissions()).toEqual([
      expect.objectContaining({
        cause: SessionOmissionCause.RevisionTooNew,
        count: overCap,
      }),
    ]);
    expect(bucket?.sessionIds).toHaveLength(MAX_OMITTED_SESSION_IDS_PER_CAUSE);
    expect(bucket?.sampleTruncated).toBe(true);
  });

  it("truncates and marks an oversized session id", async () => {
    const huge = "s".repeat(MAX_SAMPLED_IDENTIFIER_BYTES * 4);
    driveSlices(
      new Map<string, SliceBehavior>([
        [huge, { kind: "held", reason: SessionGateHoldReason.ForeignChunk }],
      ])
    );

    await upsertSessionsBatch(CONTEXT, rowLevelAckPayload([huge]), {
      readNowMs: steadyClock(1),
    });

    const bucket = bucketFor(SessionOmissionCause.ForeignChunk);
    const markerBytes = Buffer.byteLength(
      SAMPLED_IDENTIFIER_TRUNCATION_MARKER,
      "utf8"
    );
    expect(bucket?.sessionIds).toEqual([
      `${"s".repeat(
        MAX_SAMPLED_IDENTIFIER_BYTES - markerBytes
      )}${SAMPLED_IDENTIFIER_TRUNCATION_MARKER}`,
    ]);
  });

  it("reports a withheld id no cause claims rather than dropping it", async () => {
    driveSlices(
      new Map<string, SliceBehavior>([["ext-1", { kind: "unattributed" }]])
    );

    await upsertSessionsBatch(CONTEXT, rowLevelAckPayload(["ext-0", "ext-1"]), {
      readNowMs: steadyClock(2),
    });

    expect(bucketFor(SessionOmissionCause.Unattributed)).toEqual({
      cause: SessionOmissionCause.Unattributed,
      count: 1,
      sessionIds: ["ext-1"],
      sampleTruncated: false,
    });
  });

  it("stays silent for a batch that withheld nothing", async () => {
    await upsertSessionsBatch(CONTEXT, rowLevelAckPayload(["ext-0", "ext-1"]), {
      readNowMs: steadyClock(2),
    });

    expect(omissionEmissions()).toEqual([]);
    expect(warnFields()).toEqual([]);
    expect(debugFields()).toEqual([]);
  });
});
