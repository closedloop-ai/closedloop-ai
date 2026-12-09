import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type SyncedActivitySegmentRow,
  type SyncedAgentSession,
} from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { persistedSessionDetail } from "@/__tests__/support/agent-sessions/service.test-harness";
import { mocks } from "@/__tests__/support/agent-sessions/service.test-mocks";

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

vi.mock("./service/session-ingest-metadata-activity", () => ({
  writeSessionArtifactMetadata: vi.fn().mockResolvedValue(null),
  captureCommittedSessionMetadata: vi.fn(),
}));

import { agentSessionsService } from "./service";

const METRIC_NAME = "agent_sessions.sync.activity_tiling_slice_refused";
const REASON_VERSION_MISMATCH = "version_mismatch";

const ORG_ID = "org-tiling-mismatch-1";
const USER_ID = "user-tiling-mismatch-1";
const COMPUTE_TARGET_ID = "target-tiling-mismatch-1";
const PERSISTED_ARTIFACT_ID = "artifact-tiling-mismatch-1";
const SESSION_STARTED_AT = new Date("2026-08-01T09:00:00.000Z");
const SESSION_UPDATED_AT = new Date("2026-08-01T09:30:00.000Z");
const CHUNK_REVISION = 42;
const INCOMING_CLASSIFIER_VERSION = 5;

function buildSegmentRow(): SyncedActivitySegmentRow {
  return {
    phase: "implementing",
    startMs: 1000,
    endMs: 2000,
    confidence: 1,
    evidenceLayers: [],
    version: INCOMING_CLASSIFIER_VERSION,
  };
}

function buildLaterChunkSession(externalSessionId: string): SyncedAgentSession {
  return {
    externalSessionId,
    name: externalSessionId,
    status: SESSION_STATUS.ACTIVE,
    harness: "claude",
    cwd: "/tmp/project",
    model: "claude-sonnet-4",
    startedAt: SESSION_STARTED_AT.toISOString(),
    updatedAt: SESSION_UPDATED_AT.toISOString(),
    agents: [],
    events: [],
    tokenUsageByModel: [],
    dataRevision: CHUNK_REVISION,
    chunk: { index: 1, total: 3 },
    activitySegmentRows: [buildSegmentRow()],
  } as unknown as SyncedAgentSession;
}

function buildPayload(sessions: SyncedAgentSession[]) {
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "batch-tiling-mismatch-1",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: sessions.length,
    sessions,
  };
}

function buildContext() {
  return {
    organizationId: ORG_ID,
    userId: USER_ID,
    computeTargetId: COMPUTE_TARGET_ID,
  };
}

function buildExistingRow() {
  return {
    artifactId: PERSISTED_ARTIFACT_ID,
    agents: [],
    dataRevision: null,
    pendingChunkRevision: CHUNK_REVISION,
    pendingChunkTotal: 3,
    pendingChunkReceived: 1,
    sessionStartedAt: SESSION_STARTED_AT,
    sessionUpdatedAt: SESSION_UPDATED_AT,
    sessionEndedAt: null,
    awaitingInputSince: null,
    activitySegmentRowsStripped: null,
    artifact: { status: SESSION_STATUS.ACTIVE },
  };
}

function installDb(storedClassifierVersions: number[]) {
  const segmentFindFirst = vi.fn();
  for (const classifierVersion of storedClassifierVersions) {
    segmentFindFirst.mockResolvedValueOnce({ classifierVersion });
  }
  const segmentCreateMany = vi.fn().mockResolvedValue({ count: 1 });

  const db = {
    $executeRaw: vi.fn().mockResolvedValue(undefined),
    $executeRawUnsafe: vi.fn().mockResolvedValue(undefined),
    $queryRawUnsafe: vi
      .fn()
      .mockResolvedValue([
        { toolUseCount: 0n, errorCount: 0n, maxEventCreatedAt: null },
      ]),
    organization: {
      findUnique: vi.fn().mockResolvedValue({ settings: null }),
    },
    computeTarget: {
      findFirst: vi.fn().mockResolvedValue({ id: COMPUTE_TARGET_ID }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    sessionDetail: {
      findUnique: vi.fn().mockResolvedValue(buildExistingRow()),
      upsert: vi
        .fn()
        .mockResolvedValue(persistedSessionDetail(PERSISTED_ARTIFACT_ID)),
      update: vi.fn().mockResolvedValue({}),
    },
    artifact: { update: vi.fn().mockResolvedValue({}) },
    agentSessionEvent: {
      count: vi.fn().mockResolvedValue(0),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      aggregate: vi.fn().mockResolvedValue({ _max: { eventCreatedAt: null } }),
    },
    agentSessionTokenUsage: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    agentSessionTokenEvent: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    agentSessionActivitySegment: {
      findFirst: segmentFindFirst,
      createMany: segmentCreateMany,
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    artifactLink: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
    },
    sessionTranscript: { findMany: vi.fn().mockResolvedValue([]) },
  };

  mocks.withDb.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(db)
  );
  mocks.withDb.tx.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(db)
  );

  return { segmentCreateMany, segmentFindFirst };
}

function refusalEmissions(): Record<string, unknown>[] {
  return mocks.emitTelemetryMetric.mock.calls
    .map((call: unknown[]) => call[0] as Record<string, unknown>)
    .filter((emission) => emission?.metric === METRIC_NAME);
}

describe("upsertSessions — ISS-8603 tiling slice refusal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("emits ONE batch count naming only the slices the append lane refused", async () => {
    const { segmentCreateMany } = installDb([9, INCOMING_CLASSIFIER_VERSION]);

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([
        buildLaterChunkSession("ext-sess-mismatch"),
        buildLaterChunkSession("ext-sess-match"),
      ])
    );

    expect(segmentCreateMany).toHaveBeenCalledTimes(1);
    expect(refusalEmissions()).toEqual([
      expect.objectContaining({
        metric: METRIC_NAME,
        organizationId: ORG_ID,
        computeTargetId: COMPUTE_TARGET_ID,
        reason: REASON_VERSION_MISMATCH,
        count: 1,
      }),
    ]);
  });

  it("SUMS the refusals in a batch rather than reporting their presence", async () => {
    const { segmentCreateMany } = installDb([
      9,
      11,
      INCOMING_CLASSIFIER_VERSION,
    ]);

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([
        buildLaterChunkSession("ext-sess-mismatch-a"),
        buildLaterChunkSession("ext-sess-mismatch-b"),
        buildLaterChunkSession("ext-sess-match"),
      ])
    );

    expect(segmentCreateMany).toHaveBeenCalledTimes(1);
    expect(refusalEmissions()).toEqual([
      expect.objectContaining({
        metric: METRIC_NAME,
        reason: REASON_VERSION_MISMATCH,
        count: 2,
      }),
    ]);
  });

  it("stays silent when every slice matched the stored tiling version", async () => {
    const { segmentCreateMany } = installDb([INCOMING_CLASSIFIER_VERSION]);

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([buildLaterChunkSession("ext-sess-match")])
    );

    expect(segmentCreateMany).toHaveBeenCalledTimes(1);
    expect(refusalEmissions()).toEqual([]);
  });

  it("persists a slice whose sequence stored no tiling (ISS-10259)", async () => {
    const { segmentCreateMany } = installDb([]);

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([buildLaterChunkSession("ext-sess-unstaged")])
    );

    expect(segmentCreateMany).toHaveBeenCalledTimes(1);
    expect(segmentCreateMany).toHaveBeenCalledWith(
      expect.objectContaining({ skipDuplicates: true })
    );
    expect(refusalEmissions()).toEqual([]);
  });
});
