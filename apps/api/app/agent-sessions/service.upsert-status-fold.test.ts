import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type SyncedAgentSession,
} from "@repo/api/src/types/agent-session";
import {
  LEGACY_WAITING_WIRE_STATUS,
  SESSION_STATUS,
} from "@repo/api/src/types/session-status";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildDefaultAgentSessionEventMocks,
  buildSlugCounterMock,
  buildSyncedSession,
  installDb,
  persistedSessionDetail,
  SESSION_STARTED_AT,
  SESSION_UPDATED_AT,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { mocks } from "@/__tests__/support/agent-sessions/service.test-mocks";
import { SessionSyncMetric } from "./service/session-sync-metrics";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("@repo/observability/telemetry/metrics", async () => {
  const { telemetryModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return telemetryModuleMock();
});

import { agentSessionsService } from "./service";

const PERSISTED_ARTIFACT_ID = "persisted-session-1";
const UNRECOGNIZED_STATUS = "brand-new-status";

const CONTEXT = {
  organizationId: "org-1",
  userId: "user-1",
  computeTargetId: "target-1",
};

function buildExistingRow(persistedArtifactStatus: string) {
  return {
    artifactId: PERSISTED_ARTIFACT_ID,
    agents: [],
    dataRevision: null,
    sessionStartedAt: SESSION_STARTED_AT,
    sessionUpdatedAt: SESSION_UPDATED_AT,
    sessionEndedAt: null,
    artifact: { status: persistedArtifactStatus },
  };
}

function buildPayload(...sessions: SyncedAgentSession[]) {
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "0196f2df-5b7d-7e72-9e4c-8d8af9fba010",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: sessions.length,
    sessions,
  };
}

async function upsertAndReadStatuses(
  existingRow: ReturnType<typeof buildExistingRow> | null,
  incomingStatus: string
): Promise<{ create: unknown; update: unknown }> {
  const upsert = vi
    .fn()
    .mockResolvedValue(persistedSessionDetail(PERSISTED_ARTIFACT_ID));

  installDb({
    slugCounter: buildSlugCounterMock(),
    sessionDetail: {
      findUnique: vi.fn().mockResolvedValue(existingRow),
      upsert,
      update: vi.fn().mockResolvedValue({}),
    },
    agentSessionEvent: buildDefaultAgentSessionEventMocks(),
    agentSessionTokenUsage: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  });

  await agentSessionsService.upsertSessions(
    CONTEXT,
    buildPayload(buildSyncedSession({ status: incomingStatus }))
  );

  if (upsert.mock.calls.length !== 1) {
    throw new Error(
      `expected exactly one sessionDetail.upsert, saw ${upsert.mock.calls.length}`
    );
  }
  const upsertArg = upsert.mock.calls[0][0];
  return {
    create: upsertArg.create.artifact.create.status,
    update: upsertArg.update.artifact.update.status,
  };
}

async function upsertBatch(
  incomingStatuses: string[],
  options: { failAfterFirstSlice?: Error } = {}
): Promise<void> {
  installDb({
    slugCounter: buildSlugCounterMock(),
    sessionDetail: {
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi
        .fn()
        .mockResolvedValue(persistedSessionDetail(PERSISTED_ARTIFACT_ID)),
      update: vi.fn().mockResolvedValue({}),
    },
    agentSessionEvent: buildDefaultAgentSessionEventMocks(),
    agentSessionTokenUsage: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  });

  if (options.failAfterFirstSlice) {
    const realTx = mocks.withDb.tx.getMockImplementation();
    if (!realTx) {
      throw new Error("installDb did not install a withDb.tx implementation");
    }
    mocks.withDb.tx
      .mockImplementationOnce(realTx)
      .mockRejectedValueOnce(options.failAfterFirstSlice);
  }

  await agentSessionsService.upsertSessions(
    CONTEXT,
    buildPayload(
      ...incomingStatuses.map((status, index) =>
        buildSyncedSession({ externalSessionId: `sess-${index}`, status })
      )
    )
  );
}

describe("upsertSessions — ISS-5981 persist fold", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("folds an incoming `waiting` to ACTIVE instead of storing the word", async () => {
    const statuses = await upsertAndReadStatuses(
      null,
      LEGACY_WAITING_WIRE_STATUS
    );

    expect(statuses.create).toBe(SESSION_STATUS.ACTIVE);
  });

  it("folds an UNRECOGNIZED status to ACTIVE instead of storing it verbatim", async () => {
    const statuses = await upsertAndReadStatuses(null, UNRECOGNIZED_STATUS);

    expect(statuses.create).toBe(SESSION_STATUS.ACTIVE);
  });

  it("leaves an already-canonical status untouched", async () => {
    const statuses = await upsertAndReadStatuses(null, SESSION_STATUS.INACTIVE);

    expect(statuses.create).toBe(SESSION_STATUS.INACTIVE);
  });

  it("still lets a terminal row win over a non-terminal incoming status", async () => {
    const statuses = await upsertAndReadStatuses(
      buildExistingRow(SESSION_STATUS.ERROR),
      SESSION_STATUS.ACTIVE
    );

    expect(statuses.update).toBe(SESSION_STATUS.ERROR);
    expect(statuses.create).toBe(SESSION_STATUS.ACTIVE);
  });
});

describe("upsertSessions — ISS-5981 unmodelled-status telemetry", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("counts a spelling this build does not model", async () => {
    const statuses = await upsertAndReadStatuses(null, UNRECOGNIZED_STATUS);

    expect(statuses.create).toBe(SESSION_STATUS.ACTIVE);
    expect(mocks.emitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.UnmodelledStatusFolded,
        organizationId: CONTEXT.organizationId,
        computeTargetId: CONTEXT.computeTargetId,
        count: 1,
      })
    );
  });

  it.each([
    ["a canonical status", SESSION_STATUS.ACTIVE],
    ["the waiting display spelling", LEGACY_WAITING_WIRE_STATUS],
  ])("stays silent for %s", async (_, status) => {
    await upsertAndReadStatuses(null, status);

    expect(mocks.emitTelemetryMetric).not.toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.UnmodelledStatusFolded,
      })
    );
  });

  it.each(["completed", "abandoned", "running", "failed"])(
    "counts the unmodelled spelling %s now that nothing folds it",
    async (retired) => {
      await upsertAndReadStatuses(null, retired);

      expect(mocks.emitTelemetryMetric).toHaveBeenCalledWith(
        expect.objectContaining({
          metric: SessionSyncMetric.UnmodelledStatusFolded,
          unmodelledStatusSamples: [retired],
        })
      );
    }
  );

  it("carries the raw spellings so the documented fix is actionable", async () => {
    await upsertBatch([UNRECOGNIZED_STATUS, "another-unmodelled-status"]);

    expect(mocks.emitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.UnmodelledStatusFolded,
        unmodelledStatusSamples: expect.arrayContaining([
          UNRECOGNIZED_STATUS,
          "another-unmodelled-status",
        ]),
      })
    );
  });

  it("bounds the samples — caller-supplied text cannot grow the log", async () => {
    const longStatus = `x${"y".repeat(500)}`;
    await upsertBatch([
      longStatus,
      ...Array.from({ length: 7 }, (_, index) => `unmodelled-${index}`),
    ]);

    const emission = mocks.emitTelemetryMetric.mock.calls
      .map((call) => call[0])
      .find(
        (candidate) =>
          candidate?.metric === SessionSyncMetric.UnmodelledStatusFolded
      );
    expect(emission.count).toBe(8);
    expect(emission.unmodelledStatusSamples.length).toBeLessThanOrEqual(5);
    for (const sample of emission.unmodelledStatusSamples) {
      expect(sample.length).toBeLessThanOrEqual(64);
    }
  });

  it("dedupes repeated spellings so one fleet does not fill the samples", async () => {
    await upsertBatch([
      UNRECOGNIZED_STATUS,
      UNRECOGNIZED_STATUS,
      UNRECOGNIZED_STATUS,
    ]);

    const emission = mocks.emitTelemetryMetric.mock.calls
      .map((call) => call[0])
      .find(
        (candidate) =>
          candidate?.metric === SessionSyncMetric.UnmodelledStatusFolded
      );
    expect(emission.count).toBe(3);
    expect(emission.unmodelledStatusSamples).toEqual([UNRECOGNIZED_STATUS]);
  });

  it("omits the samples field entirely when nothing was unmodelled", async () => {
    await upsertAndReadStatuses(null, SESSION_STATUS.ACTIVE);

    const emissions = mocks.emitTelemetryMetric.mock.calls.map(
      (call) => call[0]
    );
    for (const emission of emissions) {
      expect(emission).not.toHaveProperty("unmodelledStatusSamples");
    }
  });

  it("emits ONCE per batch with the aggregate count", async () => {
    await upsertBatch([
      UNRECOGNIZED_STATUS,
      SESSION_STATUS.ACTIVE,
      "another-unmodelled-status",
    ]);

    const emissions = mocks.emitTelemetryMetric.mock.calls
      .map((call) => call[0])
      .filter(
        (emission) =>
          emission?.metric === SessionSyncMetric.UnmodelledStatusFolded
      );
    expect(emissions).toHaveLength(1);
    expect(emissions[0]).toEqual(expect.objectContaining({ count: 2 }));
  });

  it("still reports the committed slices when a later one rejects", async () => {
    await expect(
      upsertBatch([UNRECOGNIZED_STATUS, UNRECOGNIZED_STATUS], {
        failAfterFirstSlice: new Error("second slice rejected"),
      })
    ).rejects.toThrow("second slice rejected");

    const emissions = mocks.emitTelemetryMetric.mock.calls
      .map((call) => call[0])
      .filter(
        (emission) =>
          emission?.metric === SessionSyncMetric.UnmodelledStatusFolded
      );
    expect(emissions).toHaveLength(1);
    expect(emissions[0]).toEqual(expect.objectContaining({ count: 1 }));
  });
});
