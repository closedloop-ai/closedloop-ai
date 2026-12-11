import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type SyncedAgentSession,
} from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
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

const statusActivity = vi.hoisted(() => ({
  writeSessionArtifactMetadata: vi.fn(),
  captureCommittedSessionMetadata: vi.fn(),
}));
vi.mock("./session-ingest-metadata-activity", () => statusActivity);

import { agentSessionsService } from "../service";

beforeEach(() => {
  statusActivity.writeSessionArtifactMetadata.mockResolvedValue(null);
});

const PERSISTED_ARTIFACT_ID = "persisted-session-1";
const CONTEXT = {
  organizationId: "org-1",
  userId: "user-1",
  computeTargetId: "target-1",
};

const OLDER_UPDATED_AT = new Date(SESSION_UPDATED_AT.getTime() - 60_000);
const WEB_SEARCH_METADATA = { usageExtras: { web_search_requests: 3 } };

function pricedTokenRows(): SyncedAgentSession["tokenUsageByModel"] {
  return [
    {
      model: "claude-opus-4-5",
      inputTokens: 1000,
      outputTokens: 500,
      cacheReadTokens: 10,
      cacheWriteTokens: 5,
      estimatedCostUsd: 1.5,
    },
  ];
}

function unpricedTokenRows(): SyncedAgentSession["tokenUsageByModel"] {
  return [
    {
      model: "some-unpriced-model",
      inputTokens: 1000,
      outputTokens: 500,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    },
  ];
}

function buildPayload(session: SyncedAgentSession) {
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "batch-8515",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: 1,
    sessions: [session],
  };
}

function storedRow(overrides: Record<string, unknown> = {}) {
  return {
    artifactId: PERSISTED_ARTIFACT_ID,
    agents: [],
    dataRevision: null,
    pendingChunkRevision: null,
    pendingChunkTotal: null,
    pendingChunkReceived: null,
    sessionStartedAt: SESSION_STARTED_AT,
    sessionUpdatedAt: SESSION_UPDATED_AT,
    sessionEndedAt: null,
    activitySegmentRowsStripped: null,
    awaitingInputSince: null,
    estimatedCost: null,
    inputTokens: 0n,
    outputTokens: 0n,
    cacheReadTokens: 0n,
    cacheWriteTokens: 0n,
    artifact: { status: null },
    ...overrides,
  };
}

async function applyBatch(params: {
  session: SyncedAgentSession;
  existingRow: Record<string, unknown> | null;
}) {
  const upsert = vi
    .fn()
    .mockResolvedValue(persistedSessionDetail(PERSISTED_ARTIFACT_ID));
  const deleteMany = vi.fn().mockResolvedValue({ count: 0 });
  const createMany = vi.fn().mockResolvedValue({ count: 0 });

  installDb({
    slugCounter: buildSlugCounterMock(),
    sessionDetail: {
      findUnique: vi.fn().mockResolvedValue(params.existingRow),
      upsert,
      update: vi.fn().mockResolvedValue({}),
    },
    agentSessionEvent: buildDefaultAgentSessionEventMocks(),
    agentSessionTokenUsage: { deleteMany, createMany },
  });

  await agentSessionsService.upsertSessions(
    CONTEXT,
    buildPayload(params.session)
  );

  if (upsert.mock.calls.length !== 1) {
    throw new Error(
      `expected exactly one sessionDetail.upsert, saw ${upsert.mock.calls.length}`
    );
  }
  const arg = upsert.mock.calls[0][0];
  return {
    create: arg.create as Record<string, unknown>,
    update: arg.update as Record<string, unknown>,
    perModelReplaced: deleteMany.mock.calls.length > 0,
    createManyCalls: createMany.mock.calls.length,
  };
}

describe("ISS-8515: a STALE batch changes no cost, no counts, no per-model rows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("leaves cost, the four counts, AND the per-model rows untouched", async () => {
    const writes = await applyBatch({
      session: buildSyncedSession({
        updatedAt: OLDER_UPDATED_AT.toISOString(),
        tokenUsageByModel: pricedTokenRows(),
      }),
      existingRow: storedRow({ estimatedCost: 5 }),
    });

    expect(writes.update).not.toHaveProperty("estimatedCost");
    expect(writes.update).not.toHaveProperty("inputTokens");
    expect(writes.update).not.toHaveProperty("outputTokens");
    expect(writes.update).not.toHaveProperty("cacheReadTokens");
    expect(writes.update).not.toHaveProperty("cacheWriteTokens");
    expect(writes.perModelReplaced).toBe(false);
    expect(writes.createManyCalls).toBe(0);
  });

  it("passes the existing Session status through the ingest receipt boundary", async () => {
    const prior = {
      artifactId: PERSISTED_ARTIFACT_ID,
      status: SESSION_STATUS.ACTIVE,
      projectId: null,
      afterStatus: SESSION_STATUS.ACTIVE,
      afterProjectId: null,
    };
    statusActivity.writeSessionArtifactMetadata.mockResolvedValueOnce(prior);
    await applyBatch({
      session: buildSyncedSession({ status: SESSION_STATUS.INACTIVE }),
      existingRow: storedRow({ artifact: { status: SESSION_STATUS.ACTIVE } }),
    });

    expect(statusActivity.writeSessionArtifactMetadata).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        organizationId: CONTEXT.organizationId,
        artifactId: PERSISTED_ARTIFACT_ID,
      })
    );
    expect(statusActivity.captureCommittedSessionMetadata).toHaveBeenCalledWith(
      expect.any(Object),
      CONTEXT.organizationId,
      prior,
      PERSISTED_ARTIFACT_ID
    );
  });

  it("leaves a web-search-only stale batch untouched", async () => {
    const writes = await applyBatch({
      session: buildSyncedSession({
        updatedAt: OLDER_UPDATED_AT.toISOString(),
        metadata: WEB_SEARCH_METADATA,
      }),
      existingRow: storedRow({ estimatedCost: 5 }),
    });

    expect(writes.update).not.toHaveProperty("estimatedCost");
  });

  it("withholds the counts from the CREATE arm it may still reach under the READ COMMITTED race", async () => {
    const writes = await applyBatch({
      session: buildSyncedSession({
        updatedAt: OLDER_UPDATED_AT.toISOString(),
        tokenUsageByModel: pricedTokenRows(),
      }),
      existingRow: storedRow({ estimatedCost: 5 }),
    });

    expect(writes.create).not.toHaveProperty("inputTokens");
    expect(writes.create).not.toHaveProperty("outputTokens");
    expect(writes.create).not.toHaveProperty("cacheReadTokens");
    expect(writes.create).not.toHaveProperty("cacheWriteTokens");
    expect(writes.create.estimatedCost).toBeNull();
    expect(writes.perModelReplaced).toBe(false);
    expect(writes.createManyCalls).toBe(0);
  });

  it("is a no-op when the SAME stale batch is applied twice", async () => {
    const session = buildSyncedSession({
      updatedAt: OLDER_UPDATED_AT.toISOString(),
      tokenUsageByModel: pricedTokenRows(),
    });
    const existingRow = storedRow({ estimatedCost: 5 });

    const first = await applyBatch({ session, existingRow });
    const second = await applyBatch({ session, existingRow });

    for (const writes of [first, second]) {
      expect(writes.update).not.toHaveProperty("estimatedCost");
      expect(writes.perModelReplaced).toBe(false);
    }
  });
});

describe("ISS-8515: a FRESH batch writes all three", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("writes cost, the four counts, and replaces the per-model rows", async () => {
    const writes = await applyBatch({
      session: buildSyncedSession({ tokenUsageByModel: pricedTokenRows() }),
      existingRow: storedRow({ estimatedCost: 5 }),
    });

    expect(writes.update.estimatedCost).toBe(1.5);
    expect(writes.update.inputTokens).toBe(1000);
    expect(writes.perModelReplaced).toBe(true);
    expect(writes.createManyCalls).toBe(1);
  });
});

describe("ISS-8515: the CREATE arm always NAMES the cost", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("writes an explicit null when nothing priced the session and there is no web search", async () => {
    const writes = await applyBatch({
      session: buildSyncedSession(),
      existingRow: null,
    });

    expect(writes.create).toHaveProperty("estimatedCost");
    expect(writes.create.estimatedCost).toBeNull();
  });

  it("writes null rather than 0 when token rows carry no cost at all", async () => {
    const writes = await applyBatch({
      session: buildSyncedSession({ tokenUsageByModel: unpricedTokenRows() }),
      existingRow: null,
    });

    expect(writes.create.estimatedCost).toBeNull();
    expect(writes.create.inputTokens).toBe(1000);
  });

  it("writes a real $0 when a row reports exactly zero, never null", async () => {
    const writes = await applyBatch({
      session: buildSyncedSession({
        tokenUsageByModel: [{ ...unpricedTokenRows()[0], estimatedCostUsd: 0 }],
      }),
      existingRow: null,
    });

    expect(writes.create.estimatedCost).toBe(0);
  });

  it("prices a web-search-only create at the line item", async () => {
    const writes = await applyBatch({
      session: buildSyncedSession({ metadata: WEB_SEARCH_METADATA }),
      existingRow: null,
    });

    expect(writes.create.estimatedCost).toBeGreaterThan(0);
  });
});

describe("ISS-12251: the CREATE arm assigns the session to its uploader", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("connects the new artifact's assignee to the authenticated user", async () => {
    const writes = await applyBatch({
      session: buildSyncedSession(),
      existingRow: null,
    });

    const artifact = writes.create.artifact as {
      create: Record<string, unknown>;
    };
    expect(artifact.create.assignee).toEqual({
      connect: { id: CONTEXT.userId },
    });
  });

  it("never names the assignee on the UPDATE arm", async () => {
    const writes = await applyBatch({
      session: buildSyncedSession(),
      existingRow: storedRow(),
    });

    expect(writes.update).toHaveProperty("artifact.update.name");
    expect(JSON.stringify(writes.update)).not.toContain("assignee");
  });
});

describe("ISS-8515: the erase guard never replaces a stored numeric cost", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("preserves a stored $5 when a fresh payload cannot price its token rows", async () => {
    const writes = await applyBatch({
      session: buildSyncedSession({ tokenUsageByModel: unpricedTokenRows() }),
      existingRow: storedRow({ estimatedCost: 5 }),
    });

    expect(writes.update).not.toHaveProperty("estimatedCost");
    expect(writes.update.inputTokens).toBe(1000);
  });

  it("preserves a stored cost even when the payload carries a web-search line item", async () => {
    const writes = await applyBatch({
      session: buildSyncedSession({
        tokenUsageByModel: unpricedTokenRows(),
        metadata: WEB_SEARCH_METADATA,
      }),
      existingRow: storedRow({ estimatedCost: 5 }),
    });

    expect(writes.update).not.toHaveProperty("estimatedCost");
  });

  it("leaves a legacy stored 0 alone rather than converging it to null", async () => {
    const writes = await applyBatch({
      session: buildSyncedSession({ tokenUsageByModel: unpricedTokenRows() }),
      existingRow: storedRow({ estimatedCost: 0 }),
    });

    expect(writes.update).not.toHaveProperty("estimatedCost");
  });

  it("still overwrites when the fresh payload CAN price the session", async () => {
    const writes = await applyBatch({
      session: buildSyncedSession({ tokenUsageByModel: pricedTokenRows() }),
      existingRow: storedRow({ estimatedCost: 5 }),
    });

    expect(writes.update.estimatedCost).toBe(1.5);
  });

  it("LOCK TEST — a PARTIALLY priced payload still overwrites with the partial sum", async () => {
    const writes = await applyBatch({
      session: buildSyncedSession({
        tokenUsageByModel: [
          ...pricedTokenRows(),
          ...unpricedTokenRows(),
          { ...unpricedTokenRows()[0], model: "another-unpriced-model" },
        ],
      }),
      existingRow: storedRow({ estimatedCost: 5 }),
    });

    expect(writes.update.estimatedCost).toBe(1.5);
  });
});

describe("ISS-8515: chunked delivery of one snapshot", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("admits a later chunk carrying the SAME updatedAt as the stored watermark", async () => {
    const writes = await applyBatch({
      session: buildSyncedSession({
        updatedAt: SESSION_UPDATED_AT.toISOString(),
        tokenUsageByModel: pricedTokenRows(),
      }),
      existingRow: storedRow({ estimatedCost: 5 }),
    });

    expect(writes.update.estimatedCost).toBe(1.5);
    expect(writes.perModelReplaced).toBe(true);
  });
});
