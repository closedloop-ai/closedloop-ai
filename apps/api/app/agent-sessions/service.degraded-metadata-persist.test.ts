import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type SyncedAgentSession,
} from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { WEB_SEARCH_COST_PER_REQUEST_USD } from "@repo/cost/harness-cost-parity";
import { SESSION_WEB_SEARCH_REQUESTS_METADATA_PATH } from "@repo/cost/session-web-search-cost";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { persistedSessionDetail } from "@/__tests__/support/agent-sessions/service.test-harness";

const mocks = vi.hoisted(() => ({
  dbNull: Symbol("db-null"),
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  emitTelemetryMetric: vi.fn(),
  generateSlug: vi.fn().mockResolvedValue("SES-0002"),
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
  writeSessionArtifactMetadata: vi.fn().mockResolvedValue(null),
  captureCommittedSessionMetadata: vi.fn(),
}));

import { agentSessionsService } from "./service";

const SESSION_STARTED_AT = new Date("2026-08-24T09:00:00.000Z");
const SESSION_UPDATED_AT = new Date("2026-08-24T09:30:00.000Z");
const PERSISTED_ARTIFACT_ID = "artifact-degraded-metadata-1";
const COMPUTE_TARGET_ID = "target-degraded-1";
const ORG_ID = "org-degraded-1";
const USER_ID = "user-degraded-1";
const EXTERNAL_SESSION_ID = "ext-sess-degraded-1";

const KEPT_KEY = "entrypoint";
const WITHHELD_KEY = "usageExtras";
const DELETED_KEY = "permissionMode";

const STORED_WITHHELD_VALUE = { webSearchRequests: 7 };

const WEB_SEARCH_USAGE_EXTRAS = {
  [SESSION_WEB_SEARCH_REQUESTS_METADATA_PATH[1]]: 4,
};
const WEB_SEARCH_KEY = SESSION_WEB_SEARCH_REQUESTS_METADATA_PATH[0];

function buildSyncedSession(
  overrides: Partial<SyncedAgentSession> = {}
): SyncedAgentSession {
  return {
    externalSessionId: EXTERNAL_SESSION_ID,
    name: "Degraded Metadata Session",
    status: SESSION_STATUS.ACTIVE,
    harness: "claude",
    cwd: "/tmp/project",
    model: "claude-sonnet-4",
    startedAt: SESSION_STARTED_AT.toISOString(),
    updatedAt: SESSION_UPDATED_AT.toISOString(),
    agents: [],
    events: [],
    tokenUsageByModel: [],
    metadata: { [KEPT_KEY]: "cli" },
    ...overrides,
  };
}

function buildPayload(sessions: SyncedAgentSession[]) {
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "batch-degraded-1",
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

function installDb(storedMetadata: Record<string, unknown> | null) {
  const detailFindUnique = vi.fn(
    (args: {
      where: {
        computeTargetId_externalSessionId?: {
          computeTargetId: string;
          externalSessionId: string;
        };
      };
      select: Record<string, unknown>;
    }) => {
      if (args.select.metadata === true) {
        return Promise.resolve({ metadata: storedMetadata });
      }
      if (storedMetadata === null) {
        return Promise.resolve(null);
      }
      return Promise.resolve({
        artifactId: PERSISTED_ARTIFACT_ID,
        agents: [],
        dataRevision: null,
        pendingChunkRevision: null,
        pendingChunkTotal: null,
        pendingChunkReceived: null,
        sessionStartedAt: SESSION_STARTED_AT,
        sessionUpdatedAt: SESSION_UPDATED_AT,
        sessionEndedAt: null,
        artifact: { status: null },
      });
    }
  );
  const detailUpsert = vi
    .fn()
    .mockResolvedValue(persistedSessionDetail(PERSISTED_ARTIFACT_ID));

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
      findUnique: detailFindUnique,
      upsert: detailUpsert,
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

  return { detailFindUnique, detailUpsert };
}

function writtenMetadata(
  detailUpsert: ReturnType<typeof vi.fn>
): Record<string, unknown> {
  return detailUpsert.mock.calls[0][0].update.metadata;
}

function metadataReads(
  detailFindUnique: ReturnType<typeof vi.fn>
): { where: Record<string, unknown>; select: Record<string, unknown> }[][] {
  return detailFindUnique.mock.calls.filter(
    (call) => call[0].select.metadata === true
  );
}

describe("upsertSessionSlice — degraded metadata (ISS-8641 / ISS-8714)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reinstates the keys the payload declares it withheld", async () => {
    const { detailUpsert } = installDb({
      [KEPT_KEY]: "cli",
      [WITHHELD_KEY]: STORED_WITHHELD_VALUE,
    });

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([
        buildSyncedSession({ metadataWithheldKeys: [WITHHELD_KEY] }),
      ])
    );

    expect(writtenMetadata(detailUpsert)).toEqual({
      [KEPT_KEY]: "cli",
      [WITHHELD_KEY]: STORED_WITHHELD_VALUE,
    });
  });

  it("still deletes a stored key the payload did NOT declare withheld", async () => {
    const { detailUpsert } = installDb({
      [KEPT_KEY]: "cli",
      [WITHHELD_KEY]: STORED_WITHHELD_VALUE,
      [DELETED_KEY]: "acceptEdits",
    });

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([
        buildSyncedSession({ metadataWithheldKeys: [WITHHELD_KEY] }),
      ])
    );

    const written = writtenMetadata(detailUpsert);
    expect(written).toEqual({
      [KEPT_KEY]: "cli",
      [WITHHELD_KEY]: STORED_WITHHELD_VALUE,
    });
    expect(WITHHELD_KEY in written).toBe(true);
    expect(DELETED_KEY in written).toBe(false);
  });

  it("keeps today's wholesale replace for an unstamped payload from an older build", async () => {
    const { detailFindUnique, detailUpsert } = installDb({
      [KEPT_KEY]: "cli",
      [WITHHELD_KEY]: STORED_WITHHELD_VALUE,
    });

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([buildSyncedSession()])
    );

    expect(writtenMetadata(detailUpsert)).toEqual({ [KEPT_KEY]: "cli" });
    expect(metadataReads(detailFindUnique)).toHaveLength(0);
  });

  it("scopes the merge's metadata read by the tenant key, not by a bare row id", async () => {
    const { detailFindUnique, detailUpsert } = installDb({
      [KEPT_KEY]: "cli",
      [WITHHELD_KEY]: STORED_WITHHELD_VALUE,
    });

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([
        buildSyncedSession({ metadataWithheldKeys: [WITHHELD_KEY] }),
      ])
    );

    const reads = metadataReads(detailFindUnique);
    expect(reads).toHaveLength(1);
    expect(reads[0][0].where).toEqual({
      computeTargetId_externalSessionId: {
        computeTargetId: COMPUTE_TARGET_ID,
        externalSessionId: EXTERNAL_SESSION_ID,
      },
    });
    expect(writtenMetadata(detailUpsert)).toEqual({
      [KEPT_KEY]: "cli",
      [WITHHELD_KEY]: STORED_WITHHELD_VALUE,
    });
  });

  it("writes the degraded blob unchanged on a first delivery, with no stored row to merge", async () => {
    const { detailUpsert } = installDb(null);

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([
        buildSyncedSession({ metadataWithheldKeys: [WITHHELD_KEY] }),
      ])
    );

    expect(writtenMetadata(detailUpsert)).toEqual({ [KEPT_KEY]: "cli" });
  });

  it("lets an incoming key win over the stored copy even when the payload also lists it", async () => {
    const { detailUpsert } = installDb({
      [KEPT_KEY]: "stale-stored-value",
      [WITHHELD_KEY]: STORED_WITHHELD_VALUE,
    });

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([
        buildSyncedSession({
          metadataWithheldKeys: [KEPT_KEY, WITHHELD_KEY],
        }),
      ])
    );

    expect(writtenMetadata(detailUpsert)).toEqual({
      [KEPT_KEY]: "cli",
      [WITHHELD_KEY]: STORED_WITHHELD_VALUE,
    });
  });

  it("keeps the web-search line item in estimatedCost across a degraded resync", async () => {
    const { detailUpsert } = installDb({
      [KEPT_KEY]: "cli",
      [WEB_SEARCH_KEY]: WEB_SEARCH_USAGE_EXTRAS,
    });

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([
        buildSyncedSession({ metadataWithheldKeys: [WEB_SEARCH_KEY] }),
      ])
    );

    expect(writtenMetadata(detailUpsert)).toEqual({
      [KEPT_KEY]: "cli",
      [WEB_SEARCH_KEY]: WEB_SEARCH_USAGE_EXTRAS,
    });
    expect(detailUpsert.mock.calls[0][0].update.estimatedCost).toBeCloseTo(
      WEB_SEARCH_USAGE_EXTRAS[SESSION_WEB_SEARCH_REQUESTS_METADATA_PATH[1]] *
        WEB_SEARCH_COST_PER_REQUEST_USD,
      6
    );
  });

  it("does not error when the stored metadata is not an object", async () => {
    const { detailUpsert } = installDb(
      "not-an-object" as unknown as Record<string, unknown>
    );

    await agentSessionsService.upsertSessions(
      buildContext(),
      buildPayload([
        buildSyncedSession({ metadataWithheldKeys: [WITHHELD_KEY] }),
      ])
    );

    expect(writtenMetadata(detailUpsert)).toEqual({ [KEPT_KEY]: "cli" });
  });
});
