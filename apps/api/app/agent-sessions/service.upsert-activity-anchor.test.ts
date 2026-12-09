import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type SyncedAgentSession,
} from "@repo/api/src/types/agent-session";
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

import { agentSessionsService } from "./service";

const PERSISTED_ARTIFACT_ID = "persisted-session-1";

const CONTEXT = {
  organizationId: "org-1",
  userId: "user-1",
  computeTargetId: "target-1",
};

const OLDER_STARTED_AT = new Date("2026-05-19T09:00:00.000Z");

describe("upsertSessions — ISS-6463 activity anchor", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("seeds the create arm's lastActivityAt at the session start", async () => {
    const upsertArg = await captureUpsertArg(null, SESSION_STARTED_AT);

    expect(upsertArg.create.lastActivityAt).toEqual(SESSION_STARTED_AT);
  });

  it("never writes lastActivityAt on the update arm", async () => {
    const upsertArg = await captureUpsertArg(
      buildExistingRow(),
      OLDER_STARTED_AT
    );

    expect(upsertArg.update).not.toHaveProperty("lastActivityAt");
  });

  it("keeps the update arm clean even when the incoming start is older than the persisted row", async () => {
    const upsertArg = await captureUpsertArg(
      buildExistingRow(),
      OLDER_STARTED_AT
    );

    expect(Object.keys(upsertArg.update)).not.toContain("lastActivityAt");
    expect(upsertArg.create.lastActivityAt).toEqual(OLDER_STARTED_AT);
  });
});

function buildExistingRow() {
  return {
    artifactId: PERSISTED_ARTIFACT_ID,
    agents: [],
    dataRevision: null,
    sessionStartedAt: SESSION_STARTED_AT,
    sessionUpdatedAt: SESSION_UPDATED_AT,
    sessionEndedAt: null,
    awaitingInputSince: null,
    artifact: { status: null },
  };
}

function buildPayload(...sessions: SyncedAgentSession[]) {
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "0196f2df-5b7d-7e72-9e4c-8d8af9fba011",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: sessions.length,
    sessions,
  };
}

async function captureUpsertArg(
  existingRow: ReturnType<typeof buildExistingRow> | null,
  startedAt: Date
): Promise<{
  create: Record<string, unknown>;
  update: Record<string, unknown>;
}> {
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
    buildPayload(buildSyncedSession({ startedAt: startedAt.toISOString() }))
  );

  if (upsert.mock.calls.length !== 1) {
    throw new Error(
      `expected exactly one sessionDetail.upsert, saw ${upsert.mock.calls.length}`
    );
  }
  return upsert.mock.calls[0][0];
}
