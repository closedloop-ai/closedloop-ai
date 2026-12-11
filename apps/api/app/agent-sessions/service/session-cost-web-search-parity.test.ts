import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type SyncedAgentSession,
} from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { WEB_SEARCH_COST_PER_REQUEST_USD } from "@repo/cost/harness-cost-parity";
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

import { agentSessionsService } from "../service";

const SESSION_STARTED_AT = new Date("2026-08-22T12:00:00.000Z");
const SESSION_UPDATED_AT = new Date("2026-08-22T12:05:00.000Z");
const COMPUTE_TARGET_ID = "target-web-search-1";
const ORG_ID = "org-web-search-1";
const USER_ID = "user-web-search-1";

const TOKEN_COST_USD = 0.017_536_25;
const WEB_SEARCH_REQUESTS = 3;
const STORED_TOKEN_ONLY_COST = 0.017_536;
const STORED_TOTAL_COST = 0.047_536;

function buildSyncedSession(
  overrides: Partial<SyncedAgentSession> = {}
): SyncedAgentSession {
  return {
    externalSessionId: "ext-sess-web-search-1",
    name: "Web Search Cost Session",
    status: SESSION_STATUS.ACTIVE,
    harness: "claude",
    cwd: "/tmp/project",
    model: "claude-opus-4-5",
    startedAt: SESSION_STARTED_AT.toISOString(),
    updatedAt: SESSION_UPDATED_AT.toISOString(),
    agents: [],
    events: [],
    tokenUsageByModel: [
      {
        model: "claude-opus-4-5",
        inputTokens: 1000,
        outputTokens: 500,
        cacheReadTokens: 10,
        cacheWriteTokens: 5,
        estimatedCostUsd: TOKEN_COST_USD,
      },
    ],
    ...overrides,
  };
}

function metadataWithWebSearchRequests(count: number) {
  return { usageExtras: { web_search_requests: count } };
}

function buildPayload(sessions: SyncedAgentSession[]) {
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "batch-web-search-1",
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

function installDb() {
  const sessionDetailUpsert = vi
    .fn()
    .mockResolvedValue(persistedSessionDetail("artifact-web-search-1"));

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
    artifact: { findFirst: vi.fn().mockResolvedValue(null) },
    sessionDetail: {
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: sessionDetailUpsert,
      update: vi.fn().mockResolvedValue({}),
    },
    agentSessionEvent: {
      count: vi.fn().mockResolvedValue(0),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      aggregate: vi.fn().mockResolvedValue({ _max: { eventCreatedAt: null } }),
    },
    agentSessionTokenUsage: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    agentSessionTokenEvent: {
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    agentSessionActivitySegment: {
      findFirst: vi.fn().mockResolvedValue(null),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    agentSessionUsageRollup: {
      upsert: vi
        .fn()
        .mockResolvedValue({ artifactId: "artifact-web-search-1" }),
    },
    artifactLink: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
    },
    sessionTranscript: { findMany: vi.fn().mockResolvedValue([]) },
  };

  mocks.withDb.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(db)
  );
  mocks.withDb.tx.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(db)
  );

  return { sessionDetailUpsert };
}

function upsertedEstimatedCost(upsert: ReturnType<typeof vi.fn>): unknown {
  const args = upsert.mock.calls[0]?.[0] as
    | { create?: Record<string, unknown> }
    | undefined;
  return args?.create?.estimatedCost;
}

function upsertedMetadata(upsert: ReturnType<typeof vi.fn>): unknown {
  const args = upsert.mock.calls[0]?.[0] as
    | { create?: Record<string, unknown> }
    | undefined;
  return args?.create?.metadata;
}

describe("ISS-7821: the cloud cost derivation includes the web-search line item", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("prices a web-search session to the same total the desktop derives", async () => {
    const { sessionDetailUpsert } = installDb();

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([
        buildSyncedSession({
          metadata: metadataWithWebSearchRequests(WEB_SEARCH_REQUESTS),
        }),
      ])
    );

    expect(upsertedEstimatedCost(sessionDetailUpsert)).toBe(STORED_TOTAL_COST);
    expect(upsertedEstimatedCost(sessionDetailUpsert)).not.toBe(
      STORED_TOKEN_ONLY_COST
    );
    expect(STORED_TOTAL_COST - STORED_TOKEN_ONLY_COST).toBeCloseTo(
      WEB_SEARCH_REQUESTS * WEB_SEARCH_COST_PER_REQUEST_USD,
      9
    );
  });

  it("leaves a session that never used web search on its token total", async () => {
    const { sessionDetailUpsert } = installDb();

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([buildSyncedSession()])
    );

    expect(upsertedEstimatedCost(sessionDetailUpsert)).toBe(
      STORED_TOKEN_ONLY_COST
    );
  });

  it("charges nothing for a metadata blob whose count is absent or nonsense", async () => {
    const { sessionDetailUpsert } = installDb();

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([
        buildSyncedSession({
          metadata: { usageExtras: { web_search_requests: "not-a-number" } },
        }),
      ])
    );

    expect(upsertedEstimatedCost(sessionDetailUpsert)).toBe(
      STORED_TOKEN_ONLY_COST
    );
  });

  it("prices a session whose ONLY cost is web search, with no token rows", async () => {
    const { sessionDetailUpsert } = installDb();

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([
        buildSyncedSession({
          tokenUsageByModel: [],
          metadata: metadataWithWebSearchRequests(WEB_SEARCH_REQUESTS),
        }),
      ])
    );

    expect(upsertedEstimatedCost(sessionDetailUpsert)).toBe(
      Number((WEB_SEARCH_REQUESTS * WEB_SEARCH_COST_PER_REQUEST_USD).toFixed(6))
    );
    expect(upsertedEstimatedCost(sessionDetailUpsert)).not.toBe(0);
    const createArgs = sessionDetailUpsert.mock.calls[0]?.[0] as {
      create?: Record<string, unknown>;
    };
    expect(createArgs.create).not.toHaveProperty("inputTokens");
  });

  it("prices the metadata it PERSISTS, not the raw payload", async () => {
    const { sessionDetailUpsert } = installDb();
    const prunedMetadata = {
      ...Object.fromEntries(
        Array.from({ length: 80 }, (_, index) => [`filler${index}`, index])
      ),
      ...metadataWithWebSearchRequests(WEB_SEARCH_REQUESTS),
    };

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([buildSyncedSession({ metadata: prunedMetadata })])
    );

    expect(upsertedMetadata(sessionDetailUpsert)).not.toHaveProperty(
      "usageExtras"
    );
    expect(upsertedEstimatedCost(sessionDetailUpsert)).toBe(
      STORED_TOKEN_ONLY_COST
    );
    const survives = installDb();
    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([
        buildSyncedSession({
          metadata: metadataWithWebSearchRequests(WEB_SEARCH_REQUESTS),
        }),
      ])
    );
    expect(upsertedMetadata(survives.sessionDetailUpsert)).toHaveProperty(
      "usageExtras"
    );
    expect(upsertedEstimatedCost(survives.sessionDetailUpsert)).toBe(
      STORED_TOTAL_COST
    );
  });
});
