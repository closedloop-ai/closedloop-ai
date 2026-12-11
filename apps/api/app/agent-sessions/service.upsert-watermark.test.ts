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
  generateSlug: vi.fn().mockResolvedValue("SES-0001"),
}));

vi.mock("@repo/database", () => ({
  ArtifactSubtype: { FEATURE: "FEATURE", ISSUE: "ISSUE" },
  ArtifactType: {
    DOCUMENT: "DOCUMENT",
    BRANCH: "BRANCH",
    SESSION: "SESSION",
  },
  GitHubInstallationStatus: { ACTIVE: "ACTIVE" },
  Prisma: {
    DbNull: mocks.dbNull,
    sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
      strings,
      values,
    }),
    join: (values: unknown[]) => ({ values }),
  },
  withDb: mocks.withDb,
}));

vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: mocks.emitTelemetryMetric,
}));

vi.mock("@/lib/slug-generator", () => ({
  generateSlug: mocks.generateSlug,
}));

import { agentSessionsService } from "./service";

const SESSION_STARTED_AT = new Date("2026-07-24T09:00:00.000Z");
const SESSION_UPDATED_AT = new Date("2026-07-24T09:30:00.000Z");
const PERSISTED_ARTIFACT_ID = "artifact-watermark-test-1";
const COMPUTE_TARGET_ID = "target-watermark-1";
const ORG_ID = "org-watermark-1";
const USER_ID = "user-watermark-1";

function buildSyncedSession(
  overrides: Partial<SyncedAgentSession> = {}
): SyncedAgentSession {
  return {
    externalSessionId: "ext-sess-watermark-1",
    name: "Watermark Test Session",
    status: SESSION_STATUS.ACTIVE,
    harness: "claude",
    cwd: "/tmp/project",
    model: "claude-sonnet-4",
    startedAt: SESSION_STARTED_AT.toISOString(),
    updatedAt: SESSION_UPDATED_AT.toISOString(),
    agents: [],
    events: [],
    tokenUsageByModel: [],
    ...overrides,
  };
}

function buildPayload(sessions: SyncedAgentSession[]) {
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "batch-watermark-1",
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

function installDb(
  options: { committedRevisionByExternalId?: Record<string, number> } = {}
) {
  const computeTargetUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
  const committedRevisions = options.committedRevisionByExternalId ?? {};

  const db = {
    $executeRaw: vi.fn().mockResolvedValue(undefined),
    $queryRawUnsafe: vi
      .fn()
      .mockResolvedValue([{ toolUseCount: 0n, errorCount: 0n }]),
    organization: {
      findUnique: vi.fn().mockResolvedValue({ settings: null }),
    },
    computeTarget: {
      findFirst: vi.fn().mockResolvedValue({ id: COMPUTE_TARGET_ID }),
      updateMany: computeTargetUpdateMany,
    },
    sessionDetail: {
      findUnique: vi.fn(
        (args: {
          where: {
            computeTargetId_externalSessionId: { externalSessionId: string };
          };
        }) => {
          const externalSessionId =
            args.where.computeTargetId_externalSessionId.externalSessionId;
          const dataRevision = committedRevisions[externalSessionId];
          if (dataRevision === undefined) {
            return Promise.resolve(null);
          }
          return Promise.resolve({
            artifactId: PERSISTED_ARTIFACT_ID,
            agents: [],
            dataRevision,
            pendingChunkRevision: null,
            pendingChunkTotal: null,
            pendingChunkReceived: null,
            sessionStartedAt: SESSION_STARTED_AT,
            sessionUpdatedAt: SESSION_UPDATED_AT,
            sessionEndedAt: null,
            artifact: { status: null },
          });
        }
      ),
      upsert: vi
        .fn()
        .mockResolvedValue(persistedSessionDetail(PERSISTED_ARTIFACT_ID)),
      update: vi.fn().mockResolvedValue({}),
    },
    agentSessionEvent: {
      count: vi.fn().mockResolvedValue(0),
      aggregate: vi.fn().mockResolvedValue({ _max: { eventCreatedAt: null } }),
    },
    agentSessionTokenUsage: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    artifactLink: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
    },
    sessionTranscript: {
      findMany: vi.fn().mockResolvedValue([]),
    },
  };

  mocks.withDb.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(db)
  );
  mocks.withDb.tx.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(db)
  );

  return { computeTargetUpdateMany };
}

describe("upsertSessions — ISS-4678/ISS-4827 watermark wiring", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("advances the watermark when a batch persists at least one session row", async () => {
    const { computeTargetUpdateMany } = installDb();

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([buildSyncedSession()])
    );

    expect(computeTargetUpdateMany).toHaveBeenCalledTimes(3);
    expect(
      computeTargetUpdateMany.mock.calls[0][0].data
        .lastAgentSessionSyncSucceededAt
    ).toBeInstanceOf(Date);
    const attemptUpdateArg = computeTargetUpdateMany.mock.calls[1][0];
    const landedUpdateArg = computeTargetUpdateMany.mock.calls[2][0];
    expect(attemptUpdateArg.where.id).toBe(COMPUTE_TARGET_ID);
    expect(landedUpdateArg.where.id).toBe(COMPUTE_TARGET_ID);
    expect(attemptUpdateArg.data.lastAgentSessionSyncAttemptAt).toBeInstanceOf(
      Date
    );
    expect(landedUpdateArg.data.lastAgentSessionSyncAt).toBeInstanceOf(Date);
  });

  it("goal stage 2: persistedSessionIds reports ONLY the sessions the loop actually wrote", async () => {
    installDb({ committedRevisionByExternalId: { "ext-sess-stale": 41 } });

    const result = await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([
        buildSyncedSession({ externalSessionId: "ext-sess-written" }),

        buildSyncedSession({
          externalSessionId: "ext-sess-stale",
          dataRevision: 39,
        }),
      ])
    );

    expect(result.persistedSessionIds).toEqual(["ext-sess-written"]);
  });

  it("goal stage 2: a batch whose every slice is skipped reports no persisted ids and withholds the landed watermark", async () => {
    const { computeTargetUpdateMany } = installDb({
      committedRevisionByExternalId: { "ext-sess-stale": 41 },
    });

    const result = await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([
        buildSyncedSession({
          externalSessionId: "ext-sess-stale",
          dataRevision: 39,
        }),
      ])
    );

    expect(result.persistedSessionIds).toEqual([]);

    expect(computeTargetUpdateMany).toHaveBeenCalledTimes(2);
    expect(computeTargetUpdateMany.mock.calls[1][0].data).not.toHaveProperty(
      "lastAgentSessionSyncAt"
    );
  });

  it("moves only the SUCCESS watermark for an accepted empty batch (ISS-14953)", async () => {
    const { computeTargetUpdateMany } = installDb();

    await agentSessionsService.upsertSessions(buildContext(), buildPayload([]));

    // A batch with no sessions is a successful sync, and not an attempt to land
    // data: counting it would page an org with older history as stalled.
    expect(computeTargetUpdateMany).toHaveBeenCalledTimes(1);
    const { data } = computeTargetUpdateMany.mock.calls[0][0];
    expect(data.lastAgentSessionSyncSucceededAt).toBeInstanceOf(Date);
    expect(data).not.toHaveProperty("lastAgentSessionSyncAttemptAt");
    expect(data).not.toHaveProperty("lastAgentSessionSyncAt");
  });

  it("stamps the ATTEMPT watermark when an ACCEPTED batch fails inside its transaction", async () => {
    const { computeTargetUpdateMany } = installDb();
    const txFailure = new Error("Transaction already closed");
    mocks.withDb.tx.mockRejectedValue(txFailure);

    await expect(
      agentSessionsService.upsertSessions(
        buildContext(),
        buildPayload([buildSyncedSession()])
      )
    ).rejects.toBe(txFailure);

    expect(computeTargetUpdateMany).toHaveBeenCalledTimes(1);
    const updateArg = computeTargetUpdateMany.mock.calls[0][0];
    expect(updateArg.where.id).toBe(COMPUTE_TARGET_ID);

    expect(updateArg.data).not.toHaveProperty("lastAgentSessionSyncAt");
    expect(updateArg.data.lastAgentSessionSyncAttemptAt).toBeInstanceOf(Date);
  });

  it("stamps the LANDED-DATA watermark for partial legacy batch progress", async () => {
    const { computeTargetUpdateMany } = installDb();
    const txFailure = new Error("Transaction already closed");

    mocks.withDb.tx

      .mockResolvedValueOnce({
        persisted: true,

        observedRepositoryFullNames: [],
      })
      .mockRejectedValueOnce(txFailure);

    await expect(
      agentSessionsService.upsertSessions(
        buildContext(),
        buildPayload([
          buildSyncedSession({ externalSessionId: "ext-sess-watermark-1" }),
          buildSyncedSession({ externalSessionId: "ext-sess-watermark-2" }),
        ])
      )
    ).rejects.toBe(txFailure);

    expect(computeTargetUpdateMany).toHaveBeenCalledTimes(2);
    for (const [update] of computeTargetUpdateMany.mock.calls) {
      // ISS-14953: a batch that failed is not a successful sync.
      expect(update.data).not.toHaveProperty("lastAgentSessionSyncSucceededAt");
    }
    const attemptUpdateArg = computeTargetUpdateMany.mock.calls[0][0];
    const landedUpdateArg = computeTargetUpdateMany.mock.calls[1][0];
    expect(attemptUpdateArg.data.lastAgentSessionSyncAttemptAt).toBeInstanceOf(
      Date
    );
    expect(landedUpdateArg.data.lastAgentSessionSyncAt).toBeInstanceOf(Date);
  });

  it("still surfaces the original ingest failure when the watermark stamp itself fails", async () => {
    const { computeTargetUpdateMany } = installDb();
    const txFailure = new Error("Transaction already closed");
    mocks.withDb.tx.mockRejectedValue(txFailure);
    computeTargetUpdateMany.mockRejectedValue(
      new Error("watermark write failed")
    );

    await expect(
      agentSessionsService.upsertSessions(
        buildContext(),
        buildPayload([buildSyncedSession()])
      )
    ).rejects.toBe(txFailure);
  });
});
