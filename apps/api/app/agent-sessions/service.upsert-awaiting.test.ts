import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type SyncedAgentSession,
  type SyncedAgentSessionAgent,
} from "@repo/api/src/types/agent-session";
import {
  LEGACY_WAITING_WIRE_STATUS,
  SESSION_STATUS,
} from "@repo/api/src/types/session-status";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { persistedSessionDetail } from "@/__tests__/support/agent-sessions/service.test-harness";

const mocks = vi.hoisted(() => ({
  dbNull: Symbol("db-null"),
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  emitTelemetryMetric: vi.fn(),
  generateSlug: vi.fn().mockResolvedValue("SES-0001"),
  writeSessionArtifactMetadata: vi.fn(() => Promise.resolve(null)),
  captureCommittedSessionMetadata: vi.fn(),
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

vi.mock("./service/session-ingest-metadata-activity", () => ({
  writeSessionArtifactMetadata: mocks.writeSessionArtifactMetadata,
  captureCommittedSessionMetadata: mocks.captureCommittedSessionMetadata,
}));

import { agentSessionsService } from "./service";

const SESSION_STARTED_AT = new Date("2026-07-24T09:00:00.000Z");
const SESSION_UPDATED_AT = new Date("2026-07-24T09:30:00.000Z");
const PERSISTED_ARTIFACT_ID = "artifact-awaiting-test-1";
const COMPUTE_TARGET_ID = "target-awaiting-1";
const ORG_ID = "org-awaiting-1";
const USER_ID = "user-awaiting-1";
const AWAITING_SINCE_ISO = "2026-07-24T10:00:00.000Z";
const LAST_ACTIVITY_ISO = "2026-07-24T09:45:00.000Z";
const REOPEN_EVENT_AT = new Date("2026-07-24T11:00:00.000Z");
const SWEPT_ANCHOR = new Date("2026-07-19T07:00:00.000Z");
const SWEPT_AGENT_ID = "swept-agent";
const PAYLOAD_AGENT_ID = "payload-agent";
const CHUNK_REVISION = 42;

function buildAgent(externalAgentId: string): SyncedAgentSessionAgent {
  return {
    externalAgentId,
    name: externalAgentId,
    type: "primary",
    status: SESSION_STATUS.ACTIVE,
  };
}

function buildExistingRow(
  persistedArtifactStatus: string,
  awaitingInputSince: Date | null = null,
  agents: SyncedAgentSessionAgent[] = [],
  stagedChunkSequence: {
    pendingChunkRevision: number | null;
    pendingChunkTotal: number | null;
    pendingChunkReceived: number | null;
  } = {
    pendingChunkRevision: null,
    pendingChunkTotal: null,
    pendingChunkReceived: null,
  }
) {
  return {
    artifactId: PERSISTED_ARTIFACT_ID,
    agents,
    dataRevision: null,
    ...stagedChunkSequence,
    sessionStartedAt: SESSION_STARTED_AT,
    sessionUpdatedAt: SESSION_UPDATED_AT,
    sessionEndedAt: new Date("2026-07-24T09:15:00.000Z"),
    awaitingInputSince,
    artifact: { status: persistedArtifactStatus },
  };
}

function buildSyncedSession(
  overrides: Partial<SyncedAgentSession> = {}
): SyncedAgentSession {
  return {
    externalSessionId: "ext-sess-awaiting-1",
    name: "Awaiting Test Session",
    status: LEGACY_WAITING_WIRE_STATUS,
    harness: "claude",
    cwd: "/tmp/project",
    model: "claude-sonnet-4",
    startedAt: SESSION_STARTED_AT.toISOString(),
    updatedAt: SESSION_UPDATED_AT.toISOString(),
    agents: [],
    events: [],
    tokenUsageByModel: [],
    awaitingInputSince: AWAITING_SINCE_ISO,
    ...overrides,
  };
}

function buildPayload(session: SyncedAgentSession) {
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "batch-awaiting-1",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: 1,
    sessions: [session],
  };
}

function buildContext() {
  return {
    organizationId: ORG_ID,
    userId: USER_ID,
    computeTargetId: COMPUTE_TARGET_ID,
  };
}

function installDb(existingRow: ReturnType<typeof buildExistingRow> | null) {
  const sessionDetailUpsert = vi
    .fn()
    .mockResolvedValue(persistedSessionDetail(PERSISTED_ARTIFACT_ID));
  const sessionDetailUpdate = vi.fn().mockResolvedValue({});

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
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    sessionDetail: {
      findUnique: vi.fn(({ select }: { select?: Record<string, unknown> }) =>
        Promise.resolve(selectColumns(existingRow, select))
      ),
      upsert: sessionDetailUpsert,
      update: sessionDetailUpdate,
    },
    artifact: {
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

  return { db, sessionDetailUpsert, sessionDetailUpdate };
}

function selectColumns(
  row: Record<string, unknown> | null,
  select?: Record<string, unknown>
): Record<string, unknown> | null {
  if (row === null || select === undefined) {
    return row;
  }
  const projected: Record<string, unknown> = {};
  for (const [column, requested] of Object.entries(select)) {
    if (!requested) {
      continue;
    }
    const value = row[column];
    projected[column] =
      typeof requested === "object" && value !== null
        ? selectColumns(
            value as Record<string, unknown>,
            (requested as { select?: Record<string, unknown> }).select
          )
        : value;
  }
  return projected;
}

describe("upsertSessions — FEA-3810 awaitingInputSince invariant", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("forces awaitingInputSince to null when the persisted status is terminal (abandoned)", async () => {
    const existingRow = buildExistingRow(SESSION_STATUS.INACTIVE);
    const { sessionDetailUpsert } = installDb(existingRow);

    const session = buildSyncedSession({
      status: LEGACY_WAITING_WIRE_STATUS,
      awaitingInputSince: AWAITING_SINCE_ISO,
    });

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload(session)
    );

    expect(sessionDetailUpsert).toHaveBeenCalledOnce();
    const upsertArg = sessionDetailUpsert.mock.calls[0][0];
    expect(upsertArg.update.awaitingInputSince).toBeNull();
  });

  it("preserves the incoming awaitingInputSince when the persisted status is non-terminal (active)", async () => {
    const existingRow = buildExistingRow(SESSION_STATUS.ACTIVE);
    const { sessionDetailUpsert } = installDb(existingRow);

    const session = buildSyncedSession({
      status: SESSION_STATUS.ACTIVE,
      awaitingInputSince: AWAITING_SINCE_ISO,
    });

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload(session)
    );

    expect(sessionDetailUpsert).toHaveBeenCalledOnce();
    const upsertArg = sessionDetailUpsert.mock.calls[0][0];
    expect(upsertArg.update.awaitingInputSince).toEqual(
      new Date(AWAITING_SINCE_ISO)
    );
  });

  it("forces awaitingInputSince to null on the CREATE arm when the incoming status is terminal (abandoned)", async () => {
    const { sessionDetailUpsert } = installDb(null);

    const session = buildSyncedSession({
      status: SESSION_STATUS.INACTIVE,
      awaitingInputSince: AWAITING_SINCE_ISO,
    });

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload(session)
    );

    expect(sessionDetailUpsert).toHaveBeenCalledOnce();
    const upsertArg = sessionDetailUpsert.mock.calls[0][0];
    expect(upsertArg.create.awaitingInputSince).toBeNull();
  });
});

describe("upsertSessions — ISS-5981 awaiting anchor survives the waiting fold", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("stores the folded ACTIVE status but keeps the declared anchor", async () => {
    const { sessionDetailUpsert } = installDb(null);

    const session = buildSyncedSession({
      status: LEGACY_WAITING_WIRE_STATUS,
      awaitingInputSince: AWAITING_SINCE_ISO,
    });

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload(session)
    );

    const upsertArg = sessionDetailUpsert.mock.calls[0][0];
    expect(upsertArg.create.artifact.create.status).toBe(SESSION_STATUS.ACTIVE);
    expect(upsertArg.create.awaitingInputSince).toEqual(
      new Date(AWAITING_SINCE_ISO)
    );
  });

  it("falls back to the STORED anchor when a `waiting` payload declares none", async () => {
    const storedAnchor = new Date("2026-07-20T08:00:00.000Z");
    const existingRow = buildExistingRow(SESSION_STATUS.ACTIVE, storedAnchor);
    const { sessionDetailUpsert } = installDb(existingRow);

    const session = buildSyncedSession({
      status: LEGACY_WAITING_WIRE_STATUS,
      awaitingInputSince: null,
    });

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload(session)
    );

    const upsertArg = sessionDetailUpsert.mock.calls[0][0];
    expect(upsertArg.update.awaitingInputSince).toEqual(storedAnchor);
  });

  it("prefers the DECLARED anchor over the stored one", async () => {
    const storedAnchor = new Date("2026-07-20T08:00:00.000Z");
    const existingRow = buildExistingRow(SESSION_STATUS.ACTIVE, storedAnchor);
    const { sessionDetailUpsert } = installDb(existingRow);

    const session = buildSyncedSession({
      status: LEGACY_WAITING_WIRE_STATUS,
      awaitingInputSince: AWAITING_SINCE_ISO,
    });

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload(session)
    );

    const upsertArg = sessionDetailUpsert.mock.calls[0][0];
    expect(upsertArg.update.awaitingInputSince).toEqual(
      new Date(AWAITING_SINCE_ISO)
    );
  });

  it("synthesizes an anchor on the CREATE arm when a `waiting` payload declares none", async () => {
    const { sessionDetailUpsert } = installDb(null);

    const session = buildSyncedSession({
      status: LEGACY_WAITING_WIRE_STATUS,
      awaitingInputSince: null,
      lastActivityAt: LAST_ACTIVITY_ISO,
    });

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload(session)
    );

    const upsertArg = sessionDetailUpsert.mock.calls[0][0];
    expect(upsertArg.create.artifact.create.status).toBe(SESSION_STATUS.ACTIVE);
    expect(upsertArg.create.awaitingInputSince).toEqual(
      new Date(LAST_ACTIVITY_ISO)
    );
  });

  it("synthesizes an anchor for a legacy stored-`waiting` row that has none", async () => {
    const existingRow = buildExistingRow(LEGACY_WAITING_WIRE_STATUS, null);
    const { sessionDetailUpsert } = installDb(existingRow);

    const session = buildSyncedSession({
      status: LEGACY_WAITING_WIRE_STATUS,
      awaitingInputSince: null,
      lastActivityAt: LAST_ACTIVITY_ISO,
    });

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload(session)
    );

    const upsertArg = sessionDetailUpsert.mock.calls[0][0];
    expect(upsertArg.update.awaitingInputSince).toEqual(
      new Date(LAST_ACTIVITY_ISO)
    );
  });

  it("anchors a reopened `waiting` run that declares none to the reopening event", async () => {
    const existingRow = buildExistingRow(SESSION_STATUS.INACTIVE, null);
    const { db, sessionDetailUpdate } = installDb(existingRow);
    db.$queryRawUnsafe = vi.fn().mockResolvedValue([
      {
        toolUseCount: 0n,
        errorCount: 0n,
        maxEventCreatedAt: REOPEN_EVENT_AT,
      },
    ]);

    const session = buildSyncedSession({
      status: LEGACY_WAITING_WIRE_STATUS,
      awaitingInputSince: null,
    });

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload(session)
    );

    expect(sessionDetailUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sessionEndedAt: null,
          awaitingInputSince: REOPEN_EVENT_AT,
        }),
      })
    );
  });

  it("does NOT reopen when the STORED status is one this build cannot read", async () => {
    const existingRow = buildExistingRow("some-unmodelled-spelling", null);
    const { db, sessionDetailUpsert, sessionDetailUpdate } =
      installDb(existingRow);
    db.$queryRawUnsafe = vi.fn().mockResolvedValue([
      {
        toolUseCount: 0n,
        errorCount: 0n,
        maxEventCreatedAt: REOPEN_EVENT_AT,
      },
    ]);

    const session = buildSyncedSession({
      status: SESSION_STATUS.ACTIVE,
      awaitingInputSince: null,
    });

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload(session)
    );

    expect(sessionDetailUpsert).toHaveBeenCalled();
    expect(sessionDetailUpdate).not.toHaveBeenCalled();
  });

  it("does NOT reopen a terminal run for an unmodelled incoming status", async () => {
    const existingRow = buildExistingRow(SESSION_STATUS.INACTIVE, null);
    const { db, sessionDetailUpdate } = installDb(existingRow);
    db.$queryRawUnsafe = vi.fn().mockResolvedValue([
      {
        toolUseCount: 0n,
        errorCount: 0n,
        maxEventCreatedAt: REOPEN_EVENT_AT,
      },
    ]);

    const session = buildSyncedSession({
      status: "brand-new-status",
      awaitingInputSince: null,
    });

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload(session)
    );

    expect(sessionDetailUpdate).not.toHaveBeenCalled();
  });

  it("clears a stale anchor when a NON-waiting payload declares none", async () => {
    const storedAnchor = new Date("2026-07-20T08:00:00.000Z");
    const existingRow = buildExistingRow(SESSION_STATUS.ACTIVE, storedAnchor);
    const { sessionDetailUpsert } = installDb(existingRow);

    const session = buildSyncedSession({
      status: SESSION_STATUS.ACTIVE,
      awaitingInputSince: null,
    });

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload(session)
    );

    const upsertArg = sessionDetailUpsert.mock.calls[0][0];
    expect(upsertArg.update.awaitingInputSince).toBeNull();
  });
});

describe("upsertSessions — ISS-8604 create-arm race residue", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps a created row's awaiting anchor agreeing with the status it writes", async () => {
    const existingRow = buildExistingRow(SESSION_STATUS.INACTIVE, SWEPT_ANCHOR);
    const { sessionDetailUpsert } = installDb(existingRow);

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload(
        buildSyncedSession({
          status: LEGACY_WAITING_WIRE_STATUS,
          awaitingInputSince: null,
          lastActivityAt: LAST_ACTIVITY_ISO,
        })
      )
    );

    const upsertArg = sessionDetailUpsert.mock.calls[0][0];
    expect(upsertArg.create.artifact.create.status).toBe(SESSION_STATUS.ACTIVE);
    expect(upsertArg.create.awaitingInputSince).toEqual(
      new Date(LAST_ACTIVITY_ISO)
    );
    expect(mocks.writeSessionArtifactMetadata).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        artifactId: PERSISTED_ARTIFACT_ID,
        status: SESSION_STATUS.INACTIVE,
      })
    );
    expect(upsertArg.update.awaitingInputSince).toBeNull();
  });

  it("does not seed a created row's anchor from the swept row's anchor", async () => {
    const existingRow = buildExistingRow(SESSION_STATUS.ACTIVE, SWEPT_ANCHOR);
    const { sessionDetailUpsert } = installDb(existingRow);

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload(
        buildSyncedSession({
          status: LEGACY_WAITING_WIRE_STATUS,
          awaitingInputSince: null,
          lastActivityAt: LAST_ACTIVITY_ISO,
        })
      )
    );

    const upsertArg = sessionDetailUpsert.mock.calls[0][0];
    expect(upsertArg.create.awaitingInputSince).toEqual(
      new Date(LAST_ACTIVITY_ISO)
    );
    expect(upsertArg.update.awaitingInputSince).toEqual(SWEPT_ANCHOR);
  });

  it("does not stamp a created row with the swept row's chunk-sequence count", async () => {
    const existingRow = buildExistingRow(SESSION_STATUS.ACTIVE, null, [], {
      pendingChunkRevision: CHUNK_REVISION,
      pendingChunkTotal: 3,
      pendingChunkReceived: 1,
    });
    const { sessionDetailUpsert } = installDb(existingRow);

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload(
        buildSyncedSession({
          status: SESSION_STATUS.ACTIVE,
          dataRevision: CHUNK_REVISION,
          chunk: { index: 1, total: 3 },
        })
      )
    );

    const upsertArg = sessionDetailUpsert.mock.calls[0][0];
    expect(upsertArg.create).toMatchObject({
      dataRevision: null,
      pendingChunkRevision: null,
      pendingChunkTotal: null,
      pendingChunkReceived: null,
    });
    expect(upsertArg.update.pendingChunkReceived).toBe(2);
    expect(upsertArg.update.dataRevision).toBeUndefined();
  });

  it("does not seed a created row's roster from the swept row's agents", async () => {
    const existingRow = buildExistingRow(SESSION_STATUS.ACTIVE, null, [
      buildAgent(SWEPT_AGENT_ID),
    ]);
    const { sessionDetailUpsert } = installDb(existingRow);

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload(
        buildSyncedSession({
          status: SESSION_STATUS.ACTIVE,
          agents: [buildAgent(PAYLOAD_AGENT_ID)],
        })
      )
    );

    const upsertArg = sessionDetailUpsert.mock.calls[0][0];
    expect(
      upsertArg.create.agents.map(
        (agent: SyncedAgentSessionAgent) => agent.externalAgentId
      )
    ).toEqual([PAYLOAD_AGENT_ID]);
    expect(upsertArg.create.agentCount).toBe(1);
    expect(
      upsertArg.update.agents.map(
        (agent: SyncedAgentSessionAgent) => agent.externalAgentId
      )
    ).toEqual([SWEPT_AGENT_ID, PAYLOAD_AGENT_ID]);
    expect(upsertArg.update.agentCount).toBe(2);
  });
});
