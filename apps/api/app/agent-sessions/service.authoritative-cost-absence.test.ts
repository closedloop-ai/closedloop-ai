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
  RecordingDecimal: class {
    readonly input: unknown;
    constructor(input: unknown) {
      this.input = input;
    }
  },
}));

vi.mock("@repo/database", () => ({
  ArtifactSubtype: { FEATURE: "FEATURE", ISSUE: "ISSUE" },
  ArtifactType: { DOCUMENT: "DOCUMENT", BRANCH: "BRANCH", SESSION: "SESSION" },
  GitHubInstallationStatus: { ACTIVE: "ACTIVE" },
  Prisma: {
    DbNull: mocks.dbNull,
    Decimal: mocks.RecordingDecimal,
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

vi.mock("@/lib/slug-generator", () => ({ generateSlug: mocks.generateSlug }));

vi.mock("./service/session-ingest-metadata-activity", () => ({
  writeSessionArtifactMetadata: vi.fn().mockResolvedValue(null),
  captureCommittedSessionMetadata: vi.fn(),
}));

import { agentSessionsService } from "./service";

const SESSION_STARTED_AT = new Date("2026-07-24T09:00:00.000Z");
const SESSION_UPDATED_AT = new Date("2026-07-24T09:30:00.000Z");
const SESSION_UPDATED_AT_EARLIER = new Date("2026-07-24T09:15:00.000Z");
const SESSION_UPDATED_AT_LATER = new Date("2026-07-24T09:45:00.000Z");
const PERSISTED_ARTIFACT_ID = "artifact-authoritative-cost-1";
const COMPUTE_TARGET_ID = "target-authoritative-cost-1";
const ORG_ID = "org-authoritative-cost-1";
const USER_ID = "user-authoritative-cost-1";
const REPORTED_COST_USD = 12.5;

function buildSyncedSession(
  overrides: Partial<SyncedAgentSession> = {}
): SyncedAgentSession {
  return {
    externalSessionId: "ext-sess-authoritative-cost-1",
    name: "Authoritative Cost Session",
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
    batchId: "batch-authoritative-cost-1",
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

function installDb(storedDetail: unknown = null) {
  const sessionDetailUpsert = vi
    .fn()
    .mockResolvedValue(persistedSessionDetail(PERSISTED_ARTIFACT_ID));

  const db = {
    $executeRaw: vi.fn().mockResolvedValue(undefined),
    $queryRawUnsafe: vi
      .fn()
      .mockResolvedValue([{ toolUseCount: 0n, errorCount: 0n }]),
    organization: { findUnique: vi.fn().mockResolvedValue({ settings: null }) },
    computeTarget: {
      findFirst: vi.fn().mockResolvedValue({ id: COMPUTE_TARGET_ID }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    sessionDetail: {
      findUnique: vi.fn().mockResolvedValue(storedDetail),
      upsert: sessionDetailUpsert,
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
    sessionTranscript: { findMany: vi.fn().mockResolvedValue([]) },
  };

  mocks.withDb.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(db)
  );
  mocks.withDb.tx.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(db)
  );

  return { sessionDetailUpsert };
}

function upsertArms(call: {
  create: Record<string, unknown>;
  update: Record<string, unknown>;
}) {
  return [call.create, call.update];
}

describe("upsertSessions — an omitted authoritative cost is not written (ISS-7229)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("omits the column entirely when the payload carries no figure", async () => {
    const { sessionDetailUpsert } = installDb();

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([buildSyncedSession()])
    );

    expect(sessionDetailUpsert).toHaveBeenCalledTimes(1);
    for (const arm of upsertArms(sessionDetailUpsert.mock.calls[0][0])) {
      expect("authoritativeCostUsd" in arm).toBe(false);
    }
  });

  it("writes the column when the payload carries a figure", async () => {
    const { sessionDetailUpsert } = installDb();

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([
        buildSyncedSession({ authoritativeCostUsd: REPORTED_COST_USD }),
      ])
    );

    for (const arm of upsertArms(sessionDetailUpsert.mock.calls[0][0])) {
      expect(decimalInput(arm.authoritativeCostUsd)).toBe("12.500000");
    }
  });

  it("REFUSES a redelivered older sync that would lower a stored figure", async () => {
    const { sessionDetailUpsert } = installDb({
      artifactId: PERSISTED_ARTIFACT_ID,
      sessionUpdatedAt: SESSION_UPDATED_AT,
      authoritativeCostUsd: new mocks.RecordingDecimal("5.000000"),
    });

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([
        buildSyncedSession({
          authoritativeCostUsd: 1.5,
          updatedAt: SESSION_UPDATED_AT_EARLIER.toISOString(),
        }),
      ])
    );

    for (const arm of upsertArms(sessionDetailUpsert.mock.calls[0][0])) {
      expect(arm.authoritativeCostUsd).toBeUndefined();
    }
  });

  it("ACCEPTS a figure that advances the stored one", async () => {
    const { sessionDetailUpsert } = installDb({
      artifactId: PERSISTED_ARTIFACT_ID,
      sessionUpdatedAt: SESSION_UPDATED_AT,
      authoritativeCostUsd: new mocks.RecordingDecimal("5.000000"),
    });

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([buildSyncedSession({ authoritativeCostUsd: 9 })])
    );

    for (const arm of upsertArms(sessionDetailUpsert.mock.calls[0][0])) {
      expect(decimalInput(arm.authoritativeCostUsd)).toBe("9.000000");
    }
  });

  it("ACCEPTS a corrected-LOWER figure from a newer capture", async () => {
    const { sessionDetailUpsert } = installDb({
      artifactId: PERSISTED_ARTIFACT_ID,
      sessionUpdatedAt: SESSION_UPDATED_AT,
      authoritativeCostUsd: new mocks.RecordingDecimal("5.000000"),
    });

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([
        buildSyncedSession({
          authoritativeCostUsd: 1.5,
          updatedAt: SESSION_UPDATED_AT_LATER.toISOString(),
        }),
      ])
    );

    for (const arm of upsertArms(sessionDetailUpsert.mock.calls[0][0])) {
      expect(decimalInput(arm.authoritativeCostUsd)).toBe("1.500000");
    }
  });

  it("lands a FIRST figure even when the delivery is stale", async () => {
    const { sessionDetailUpsert } = installDb({
      artifactId: PERSISTED_ARTIFACT_ID,
      sessionUpdatedAt: SESSION_UPDATED_AT,
      authoritativeCostUsd: null,
    });

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([
        buildSyncedSession({
          authoritativeCostUsd: REPORTED_COST_USD,
          updatedAt: SESSION_UPDATED_AT_EARLIER.toISOString(),
        }),
      ])
    );

    for (const arm of upsertArms(sessionDetailUpsert.mock.calls[0][0])) {
      expect(decimalInput(arm.authoritativeCostUsd)).toBe("12.500000");
    }
  });

  it("writes a REPORTED zero, which is a measurement rather than an absence", async () => {
    const { sessionDetailUpsert } = installDb();

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([buildSyncedSession({ authoritativeCostUsd: 0 })])
    );

    for (const arm of upsertArms(sessionDetailUpsert.mock.calls[0][0])) {
      expect("authoritativeCostUsd" in arm).toBe(true);
      expect(decimalInput(arm.authoritativeCostUsd)).toBe("0.000000");
    }
  });

  it("hands the driver the six-place figure the guard admitted, not the raw double", async () => {
    const { sessionDetailUpsert } = installDb();

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([
        buildSyncedSession({ authoritativeCostUsd: 99_999_999.999_999_5 }),
      ])
    );

    for (const arm of upsertArms(sessionDetailUpsert.mock.calls[0][0])) {
      expect(decimalInput(arm.authoritativeCostUsd)).toBe("99999999.999999");
    }
  });
});

function decimalInput(value: unknown): unknown {
  return value instanceof mocks.RecordingDecimal
    ? (value as { input: unknown }).input
    : value;
}
