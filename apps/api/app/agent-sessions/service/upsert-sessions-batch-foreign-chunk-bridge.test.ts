import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type SyncedAgentSession,
} from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { persistedSessionDetail } from "@/__tests__/support/agent-sessions/service.test-harness";

const mocks = vi.hoisted(() => ({
  dbNull: Symbol("db-null"),
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  emitTelemetryMetric: vi.fn(),
  logError: vi.fn(),
  logWarn: vi.fn(),
  logDebug: vi.fn(),
  recordObservedRepositories: vi.fn(),
  stampIngestSyncWatermark: vi.fn(),
  stampIngestWatermarkAfterFailedBatch: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  ArtifactType: { DOCUMENT: "DOCUMENT", BRANCH: "BRANCH", SESSION: "SESSION" },
  GitHubInstallationStatus: { ACTIVE: "ACTIVE" },
  Prisma: { DbNull: mocks.dbNull },
  SessionOrigin: { DESKTOP_SYNC: "DESKTOP_SYNC", LOOP: "LOOP" },
  withDb: mocks.withDb,
}));
vi.mock("@repo/observability/log", () => ({
  log: { error: mocks.logError, warn: mocks.logWarn, debug: mocks.logDebug },
}));
vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: mocks.emitTelemetryMetric,
}));
vi.mock("@/lib/github/observed-repository-store", () => ({
  recordObservedRepositories: mocks.recordObservedRepositories,
}));
vi.mock("./ingest-sync-stamp", () => ({
  stampIngestSyncWatermark: mocks.stampIngestSyncWatermark,
  stampIngestWatermarkAfterFailedBatch:
    mocks.stampIngestWatermarkAfterFailedBatch,
}));
vi.mock("./artifact-links/slug-links", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./artifact-links/slug-links")>()),
  resolveArtifactSlugMap: vi.fn().mockResolvedValue(new Map()),
}));
vi.mock("@/app/settings/frustration-setting-service", () => ({
  frustrationSettingService: { isFrustrationEnabled: async () => false },
}));

import { SessionOmissionCause } from "./session-omission-report";
import { SessionSyncMetric } from "./session-sync-metrics";
import { upsertSessionsBatch } from "./upsert-sessions-batch";

const ORGANIZATION_ID = "org-foreign-chunk-1";
const COMPUTE_TARGET_ID = "target-foreign-chunk-1";
const EXTERNAL_SESSION_ID = "ext-foreign-chunk-1";
const CONTEXT = {
  organizationId: ORGANIZATION_ID,
  userId: "user-foreign-chunk-1",
  computeTargetId: COMPUTE_TARGET_ID,
};
const OMISSION_MESSAGE = "Desktop agent sessions withheld from the ack echo";

const STAGED_PENDING_REVISION = 4;
const INCOMING_REVISION = 5;

function buildSession(): SyncedAgentSession {
  return {
    externalSessionId: EXTERNAL_SESSION_ID,
    name: "Foreign Chunk Session",
    status: SESSION_STATUS.ACTIVE,
    harness: "claude",
    cwd: "/tmp/project",
    model: "claude-sonnet-4",
    startedAt: "2026-08-24T09:00:00.000Z",
    updatedAt: "2026-08-24T09:30:00.000Z",
    agents: [],
    events: [],
    tokenUsageByModel: [],
    metadata: {},
    dataRevision: INCOMING_REVISION,
    chunk: { index: 1, total: 3 },
  };
}

function buildPayload(session: SyncedAgentSession) {
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "batch-foreign-chunk-1",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: 1,
    sessions: [session],
    wantsAcceptedSessionIds: true,
  };
}

function installDb(): { detailUpsert: ReturnType<typeof vi.fn> } {
  const detailUpsert = vi
    .fn()
    .mockResolvedValue(persistedSessionDetail("artifact-1"));
  const db = {
    $executeRaw: vi.fn().mockResolvedValue(undefined),
    computeTarget: {
      findFirst: vi.fn().mockResolvedValue({ id: COMPUTE_TARGET_ID }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    sessionDetail: {
      findUnique: vi.fn().mockResolvedValue({
        artifactId: "artifact-1",
        agents: [],
        dataRevision: 3,
        pendingChunkRevision: STAGED_PENDING_REVISION,
        pendingChunkTotal: 3,
        pendingChunkReceived: 1,
        sessionStartedAt: new Date("2026-08-24T09:00:00.000Z"),
        sessionUpdatedAt: new Date("2026-08-24T09:30:00.000Z"),
        sessionEndedAt: null,
        artifact: { status: null },
      }),
      upsert: detailUpsert,
      update: vi.fn().mockResolvedValue({}),
    },
  };
  mocks.withDb.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(db)
  );
  mocks.withDb.tx.mockImplementation((callback: (tx: unknown) => unknown) =>
    callback(db)
  );
  return { detailUpsert };
}

function omissionBuckets(): {
  cause: SessionOmissionCause;
  count: number;
  sessionIds: string[];
}[] {
  return [...mocks.logWarn.mock.calls, ...mocks.logDebug.mock.calls]
    .filter((call) => call[0] === OMISSION_MESSAGE)
    .flatMap((call) => call[1].causes);
}

describe("upsertSessionsBatch — real foreign-chunk omission (ISS-8781)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.stampIngestSyncWatermark.mockResolvedValue(undefined);
  });

  it("names a genuine foreign chunk under foreign_chunk, not unattributed", async () => {
    const { detailUpsert } = installDb();

    const result = await upsertSessionsBatch(
      CONTEXT,
      buildPayload(buildSession()) as never
    );

    expect(detailUpsert).not.toHaveBeenCalled();
    expect(result.persistedSessionIds).toEqual([]);

    expect(omissionBuckets()).toEqual([
      {
        cause: SessionOmissionCause.ForeignChunk,
        count: 1,
        sessionIds: [EXTERNAL_SESSION_ID],
        sampleTruncated: false,
      },
    ]);
    expect(mocks.emitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.SessionWithheldFromAck,
        cause: SessionOmissionCause.ForeignChunk,
        count: 1,
      })
    );
    expect(mocks.emitTelemetryMetric).not.toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.ActivityTilingSliceRefused,
      })
    );
  });
});
