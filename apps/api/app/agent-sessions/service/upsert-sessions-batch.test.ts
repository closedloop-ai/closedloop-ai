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

import type { DesktopAgentSessionsPayload } from "@repo/api/src/types/agent-session";
import { BranchActivityEvidenceCompleteness } from "@repo/api/src/types/branch-activity";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  ArtifactRefTargetKind,
  type SyncedArtifactRef,
} from "@repo/api/src/types/session-artifact-link";
import { EVENT } from "@/__tests__/support/agent-sessions/monitored-session-activity.test-fixtures";
import {
  buildBatch,
  buildPayload,
  buildRowLevelAckPayload,
  buildSession,
} from "@/__tests__/support/agent-sessions/upsert-sessions-batch.test-fixtures";
import {
  ACTIVITY_TILING_STRIPPED_EVENT,
  activityTilingStrippedThrottle,
} from "./activity-tiling-strip";
import { SessionSyncMetric } from "./session-sync-metrics";
import {
  MAX_OBSERVED_REPOSITORIES_PER_SYNC_REQUEST,
  upsertSessionsBatch,
} from "./upsert-sessions-batch";

const ORGANIZATION_ID = "org-batch-1";
const CONTEXT = {
  organizationId: ORGANIZATION_ID,
  userId: "user-batch-1",
  computeTargetId: "target-batch-1",
};

function failSliceFor(externalSessionId: string, error: Error) {
  mocks.upsertSessionSlice.mockImplementation(
    (_tx: unknown, input: { session: { externalSessionId: string } }) => {
      if (input.session.externalSessionId === externalSessionId) {
        throw error;
      }
      return {
        persisted: true,
        observedRepositoryFullNames: [],
        indexKeyProjections: 0,
      };
    }
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  activityTilingStrippedThrottle.clear();
  mocks.withDb.mockImplementation((fn: (db: unknown) => unknown) =>
    fn({ computeTarget: { findFirst: async () => ({ id: "target-batch-1" }) } })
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

describe("upsertSessionsBatch — failing-slice isolation", () => {
  it("ingests the sessions around a failing slice and omits only its id", async () => {
    failSliceFor("ext-1", new Error("tx timeout"));

    await expect(
      upsertSessionsBatch(CONTEXT, buildRowLevelAckPayload(3))
    ).resolves.toEqual({ persistedSessionIds: ["ext-0", "ext-2"] });

    expect(mocks.upsertSessionSlice).toHaveBeenCalledTimes(3);
    expect(mocks.stampIngestSyncWatermark).toHaveBeenCalledTimes(1);
  });

  it("names the failing session in the log and counts the skip", async () => {
    const error = new Error("tx timeout");
    failSliceFor("ext-1", error);

    await upsertSessionsBatch(CONTEXT, buildRowLevelAckPayload(3));

    expect(mocks.logError).toHaveBeenCalledTimes(1);
    expect(mocks.logError).toHaveBeenCalledWith(
      "Desktop agent session slices failed",
      expect.objectContaining({
        failedSessionCount: 1,
        failures: [{ error, externalSessionId: "ext-1" }],
      })
    );
    expect(mocks.emitTelemetryMetric).toHaveBeenCalledWith({
      metric: SessionSyncMetric.SliceFailed,
      organizationId: ORGANIZATION_ID,
      count: 1,
    });
  });

  it("emits one log and one count for a batch, not one per failing session", async () => {
    mocks.upsertSessionSlice.mockImplementation(
      (_tx: unknown, input: { session: { externalSessionId: string } }) => {
        if (input.session.externalSessionId === "ext-2") {
          return {
            persisted: true,
            observedRepositoryFullNames: [],
            indexKeyProjections: 0,
          };
        }
        throw new Error(`poison ${input.session.externalSessionId}`);
      }
    );

    await upsertSessionsBatch(CONTEXT, buildRowLevelAckPayload(3));

    expect(mocks.logError).toHaveBeenCalledTimes(1);
    expect(mocks.logError).toHaveBeenCalledWith(
      "Desktop agent session slices failed",
      expect.objectContaining({ failedSessionCount: 2 })
    );
    const sliceFailedEmissions = mocks.emitTelemetryMetric.mock.calls
      .map((call) => call[0])
      .filter((arg) => arg?.metric === SessionSyncMetric.SliceFailed);
    expect(sliceFailedEmissions).toEqual([
      {
        metric: SessionSyncMetric.SliceFailed,
        organizationId: ORGANIZATION_ID,
        count: 2,
      },
    ]);
  });

  it("isolates a failing slice from ones that declined to write", async () => {
    const error = new Error("tx timeout");
    mocks.upsertSessionSlice.mockImplementation(
      (_tx: unknown, input: { session: { externalSessionId: string } }) => {
        if (input.session.externalSessionId === "ext-1") {
          throw error;
        }
        return {
          persisted: false,
          observedRepositoryFullNames: [],
          indexKeyProjections: 0,
        };
      }
    );

    await expect(
      upsertSessionsBatch(CONTEXT, buildRowLevelAckPayload(3))
    ).resolves.toEqual({ persistedSessionIds: [] });
    expect(mocks.upsertSessionSlice).toHaveBeenCalledTimes(3);
  });

  it("still rejects the batch when every slice threw", async () => {
    const error = new Error("pool exhausted");
    mocks.upsertSessionSlice.mockImplementation(() => {
      throw error;
    });

    await expect(
      upsertSessionsBatch(CONTEXT, buildRowLevelAckPayload(3))
    ).rejects.toThrow(error);
    expect(mocks.stampIngestWatermarkAfterFailedBatch).toHaveBeenCalledTimes(1);
    expect(mocks.stampIngestSyncWatermark).not.toHaveBeenCalled();
    expect(mocks.emitTelemetryMetric).not.toHaveBeenCalledWith(
      expect.objectContaining({ metric: SessionSyncMetric.SliceFailed })
    );
    expect(mocks.logError).not.toHaveBeenCalled();
  });

  it("rejects the whole batch when the client cannot read a partial ack", async () => {
    failSliceFor("ext-1", new Error("tx timeout"));

    await expect(upsertSessionsBatch(CONTEXT, buildPayload(3))).rejects.toThrow(
      "tx timeout"
    );
    expect(mocks.upsertSessionSlice).toHaveBeenCalledTimes(2);
    expect(mocks.emitTelemetryMetric).not.toHaveBeenCalledWith(
      expect.objectContaining({ metric: SessionSyncMetric.SliceFailed })
    );
  });
});

describe("upsertSessionsBatch — observed repository discovery", () => {
  function observeRepositories(perSession: (index: number) => string[]) {
    mocks.upsertSessionSlice.mockImplementation(
      (_tx: unknown, input: { session: { externalSessionId: string } }) => ({
        persisted: true,
        observedRepositoryFullNames: perSession(
          Number(input.session.externalSessionId.split("-")[1])
        ),
        indexKeyProjections: 0,
      })
    );
  }

  it("writes the batch's unrecorded repositories once, with each one's session weight", async () => {
    observeRepositories((index) => ["acme/shared", `acme/only-${index}`]);

    await upsertSessionsBatch(CONTEXT, buildPayload(2));

    expect(mocks.recordObservedRepositories).toHaveBeenCalledTimes(1);
    const call = mocks.recordObservedRepositories.mock.calls[0]?.[0];
    expect(call.organizationId).toBe(ORGANIZATION_ID);
    expect(
      [...call.observations].sort(
        (
          left: { repositoryFullName: string },
          right: { repositoryFullName: string }
        ) => left.repositoryFullName.localeCompare(right.repositoryFullName)
      )
    ).toEqual([
      { repositoryFullName: "acme/only-0", observedSessionCount: 1 },
      { repositoryFullName: "acme/only-1", observedSessionCount: 1 },
      { repositoryFullName: "acme/shared", observedSessionCount: 2 },
    ]);
    expect(mocks.emitTelemetryMetric).toHaveBeenCalledWith({
      metric: SessionSyncMetric.ObservedRepositoryRecorded,
      organizationId: ORGANIZATION_ID,
      computeTargetId: CONTEXT.computeTargetId,
      count: 3,
      droppedCount: 0,
    });
  });

  it("records nothing for a slice that failed", async () => {
    mocks.upsertSessionSlice.mockImplementation(
      (_tx: unknown, input: { session: { externalSessionId: string } }) => {
        if (input.session.externalSessionId === "ext-1") {
          throw new Error("tx timeout");
        }
        return {
          persisted: true,
          observedRepositoryFullNames: ["acme/committed"],
          indexKeyProjections: 0,
        };
      }
    );

    await upsertSessionsBatch(CONTEXT, buildRowLevelAckPayload(2));

    const call = mocks.recordObservedRepositories.mock.calls[0]?.[0];
    expect(call.observations).toEqual([
      { repositoryFullName: "acme/committed", observedSessionCount: 1 },
    ]);
  });

  it("ingests the batch and counts the loss when the discovery write throws", async () => {
    observeRepositories(() => ["acme/widget"]);
    mocks.recordObservedRepositories.mockRejectedValue(
      new Error("db unavailable")
    );

    await expect(
      upsertSessionsBatch(CONTEXT, buildPayload(2))
    ).resolves.toEqual({ persistedSessionIds: ["ext-0", "ext-1"] });

    expect(mocks.emitTelemetryMetric).toHaveBeenCalledWith({
      metric: SessionSyncMetric.ObservedRepositoryWriteFailed,
      organizationId: ORGANIZATION_ID,
      computeTargetId: CONTEXT.computeTargetId,
      count: 1,
    });
    expect(mocks.emitTelemetryMetric).not.toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.ObservedRepositoryRecorded,
      })
    );
  });

  it("counts a repository dropped by two sessions once, not twice", async () => {
    const overflowNames = Array.from(
      { length: MAX_OBSERVED_REPOSITORIES_PER_SYNC_REQUEST + 2 },
      (_, index) => `acme/repo-${index}`
    );
    observeRepositories(() => overflowNames);

    await upsertSessionsBatch(CONTEXT, buildPayload(3));

    expect(mocks.emitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.ObservedRepositoryRecorded,
        count: MAX_OBSERVED_REPOSITORIES_PER_SYNC_REQUEST,
        droppedCount: 2,
      })
    );
  });

  it("caps the distinct repositories one batch may record and reports what it dropped", async () => {
    const overflow = MAX_OBSERVED_REPOSITORIES_PER_SYNC_REQUEST + 3;
    observeRepositories(() =>
      Array.from({ length: overflow }, (_, index) => `acme/repo-${index}`)
    );

    await upsertSessionsBatch(CONTEXT, buildPayload(1));

    const call = mocks.recordObservedRepositories.mock.calls[0]?.[0];
    expect(call.observations).toHaveLength(
      MAX_OBSERVED_REPOSITORIES_PER_SYNC_REQUEST
    );
    expect(mocks.emitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.ObservedRepositoryRecorded,
        count: MAX_OBSERVED_REPOSITORIES_PER_SYNC_REQUEST,
        droppedCount: 3,
      })
    );
  });

  it("writes nothing when every repository the batch named is already recorded", async () => {
    observeRepositories(() => []);

    await upsertSessionsBatch(CONTEXT, buildPayload(2));

    expect(mocks.recordObservedRepositories).not.toHaveBeenCalled();
  });
});

function monitoredActivityCarrier() {
  return {
    completeness: BranchActivityEvidenceCompleteness.Complete,
    events: [EVENT],
  };
}

describe("upsertSessionsBatch — tiling-strip monitored event (ISS-7265)", () => {
  it("raises the monitored event for a stripped session the batch persisted", async () => {
    await upsertSessionsBatch(CONTEXT, buildStrippedTilingPayload());

    expect(mocks.logWarn).toHaveBeenCalledTimes(1);
    expect(mocks.logWarn).toHaveBeenCalledWith(ACTIVITY_TILING_STRIPPED_EVENT, {
      computeTargetId: CONTEXT.computeTargetId,
      organizationId: ORGANIZATION_ID,
      strippedSessionCount: 1,
      occurrences: 1,
    });
  });

  it("stays silent when the stripped session's slice never persisted", async () => {
    failSliceFor("ext-stripped", new Error("slice blew up"));

    await upsertSessionsBatch(CONTEXT, buildStrippedTilingPayload());

    expect(mocks.logWarn).not.toHaveBeenCalledWith(
      ACTIVITY_TILING_STRIPPED_EVENT,
      expect.anything()
    );
  });

  it("still reports a stripped session that committed but was withheld from the ack echo", async () => {
    mocks.upsertSessionSlice.mockImplementation(
      (_tx: unknown, input: { session: { externalSessionId: string } }) => ({
        persisted: true,
        retryRequired: input.session.externalSessionId === "ext-stripped",
        observedRepositoryFullNames: [],
        indexKeyProjections: 0,
      })
    );

    const result = await upsertSessionsBatch(
      CONTEXT,
      buildStrippedTilingPayload()
    );

    expect(result.persistedSessionIds).toEqual(["ext-clean"]);
    expect(mocks.logWarn).toHaveBeenCalledWith(
      ACTIVITY_TILING_STRIPPED_EVENT,
      expect.objectContaining({ strippedSessionCount: 1 })
    );
  });

  it("stays silent for a batch in which nothing was stripped", async () => {
    await upsertSessionsBatch(CONTEXT, buildRowLevelAckPayload(2));

    expect(mocks.logWarn).not.toHaveBeenCalled();
  });

  it("stays silent for a NON-FINAL chunk of a stripped session", async () => {
    await upsertSessionsBatch(
      CONTEXT,
      buildChunkedStrippedPayload({ index: 0, total: 3 })
    );

    expect(mocks.logWarn).not.toHaveBeenCalled();
  });

  it("reports the stripped session on the FINAL chunk of its split", async () => {
    await upsertSessionsBatch(
      CONTEXT,
      buildChunkedStrippedPayload({ index: 2, total: 3 })
    );

    expect(mocks.logWarn).toHaveBeenCalledWith(
      ACTIVITY_TILING_STRIPPED_EVENT,
      expect.objectContaining({ strippedSessionCount: 1 })
    );
  });
});

function buildStrippedTilingPayload(): DesktopAgentSessionsPayload {
  return buildBatch(
    [
      buildSession({
        externalSessionId: "ext-stripped",
        activitySegmentRowsStripped: true,
      }),
      buildSession({ externalSessionId: "ext-clean" }),
    ],
    { wantsAcceptedSessionIds: true }
  );
}

describe("upsertSessionsBatch — oversized monitored-activity payloads", () => {
  const LONE_SESSION_TARGET_COUNT = 1201;
  const BATCH_SESSION_COUNT = 40;
  const TARGETS_PER_BATCHED_SESSION = 37;

  function monitoredBranchRefs(
    count: number,
    sessionIndex: number
  ): SyncedArtifactRef[] {
    return Array.from({ length: count }, (_, index) => ({
      kind: ArtifactRefTargetKind.Branch,
      repositoryFullName: "acme/app",
      branchName: `feature/s${sessionIndex}-branch-${index}`,
      method: ArtifactRefMethod.McpToolCall,
      relation: ArtifactRefRelation.Reviewed,
      monitoredSessionActivity: monitoredActivityCarrier(),
    }));
  }

  it("admits a LONE session naming far more monitored targets than any batch ever bounded", async () => {
    const refs = monitoredBranchRefs(LONE_SESSION_TARGET_COUNT, 0);

    await expect(
      upsertSessionsBatch(
        CONTEXT,
        buildBatch([
          buildSession({ externalSessionId: "ext-0", artifactRefs: refs }),
        ])
      )
    ).resolves.toEqual({ persistedSessionIds: ["ext-0"] });

    expect(mocks.upsertSessionSlice).toHaveBeenCalledTimes(1);
    const deliveredRefs =
      mocks.upsertSessionSlice.mock.calls[0][1].session.artifactRefs;
    expect(deliveredRefs).toHaveLength(LONE_SESSION_TARGET_COUNT);
    expect(
      new Set(
        deliveredRefs.map((ref: { branchName: string }) => ref.branchName)
      ).size
    ).toBe(LONE_SESSION_TARGET_COUNT);
  });

  it("persists EVERY session of a batch whose combined targets exceed any former budget", async () => {
    const sessions = Array.from(
      { length: BATCH_SESSION_COUNT },
      (_, sessionIndex) =>
        buildSession({
          externalSessionId: `ext-${sessionIndex}`,
          artifactRefs: monitoredBranchRefs(
            TARGETS_PER_BATCHED_SESSION,
            sessionIndex
          ),
        })
    );

    await expect(
      upsertSessionsBatch(CONTEXT, buildBatch(sessions))
    ).resolves.toEqual({
      persistedSessionIds: sessions.map((session) => session.externalSessionId),
    });

    expect(mocks.upsertSessionSlice).toHaveBeenCalledTimes(BATCH_SESSION_COUNT);
    expect(BATCH_SESSION_COUNT * TARGETS_PER_BATCHED_SESSION).toBeGreaterThan(
      1000
    );
  });

  it("does not reject a payload whose targets repeat across sessions", async () => {
    const shared = monitoredBranchRefs(TARGETS_PER_BATCHED_SESSION, 0);

    await expect(
      upsertSessionsBatch(
        CONTEXT,
        buildBatch([
          buildSession({ externalSessionId: "ext-0", artifactRefs: shared }),
          buildSession({ externalSessionId: "ext-1", artifactRefs: shared }),
          buildSession({ externalSessionId: "ext-2", artifactRefs: shared }),
        ])
      )
    ).resolves.toEqual({
      persistedSessionIds: ["ext-0", "ext-1", "ext-2"],
    });

    expect(mocks.upsertSessionSlice).toHaveBeenCalledTimes(3);
  });
});

function buildChunkedStrippedPayload(chunk: {
  index: number;
  total: number;
}): DesktopAgentSessionsPayload {
  return buildBatch(
    [
      buildSession({
        externalSessionId: "ext-stripped",
        activitySegmentRowsStripped: true,
        chunk,
      }),
    ],
    { wantsAcceptedSessionIds: true }
  );
}
