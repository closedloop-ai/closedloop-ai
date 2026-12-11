import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  DesktopAgentSessionsAckReason,
} from "@repo/api/src/types/agent-session";
import {
  ACCEPTED_AGENT_SESSION_SYNC_SCHEMA_VERSIONS,
  AGENT_SESSION_SYNC_SCHEMA_VERSION_V1,
} from "@repo/api/src/types/agent-session-sync-schema-version";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  desktopAgentSessionsHandlerContext as baseContext,
  upsertBatchMock,
} from "./__tests__/desktop-agent-sessions-handler-fixtures";
import { handleDesktopAgentSessionsEvent } from "./desktop-agent-sessions-handler";
import { parseDesktopAgentSessionsPayload } from "./desktop-agent-sessions-schema";

const { mockEmitTelemetryMetric, mockLog } = vi.hoisted(() => ({
  mockEmitTelemetryMetric: vi.fn(),
  mockLog: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("@repo/observability/log", () => ({ log: mockLog }));
vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: mockEmitTelemetryMetric,
}));

const EXTERNAL_SESSION_ID = "sess-v1-compat";
const EXTERNAL_EVENT_ID = "evt-v1-compat";

function v1Event() {
  return {
    externalEventId: EXTERNAL_EVENT_ID,
    agentExternalId: "agent-1",
    eventType: "tool_use",
    toolName: "Bash",
    summary: "ran the build and it failed on a type error",
    data: { command: "pnpm build", stdout: "TS2345: ..." },
    createdAt: "2026-05-20T17:02:00.000Z",
  };
}

function v1Session() {
  return {
    externalSessionId: EXTERNAL_SESSION_ID,
    name: "Installed v1 desktop session",
    status: SESSION_STATUS.ACTIVE,
    harness: "claude",
    cwd: "/tmp/worktree",
    model: "claude-sonnet-4",
    startedAt: "2026-05-20T17:00:00.000Z",
    updatedAt: "2026-05-20T17:05:00.000Z",
    metadata: { source: "desktop" },
    attribution: {
      repositoryFullName: "closedloop-ai/closedloop-ai",
      worktreePath: null,
      sourceArtifactId: "artifact-1",
      sourceLoopId: null,
      baseBranch: null,
    },
    agents: [],
    events: [v1Event()],
    tokenUsageByModel: [
      {
        model: "claude-sonnet-4",
        inputTokens: 100,
        outputTokens: 25,
        cacheReadTokens: 10,
        cacheWriteTokens: 5,
        estimatedCostUsd: 0.01,
      },
    ],
  };
}

function batchAtVersion(schemaVersion: number) {
  return {
    schemaVersion,
    batchId: "7bf9fe88-9a77-471d-a0ce-2b14a7fd5f4a",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: 1,
    sessions: [v1Session()],
  };
}

beforeEach(() => {
  mockEmitTelemetryMetric.mockReset();
  mockLog.warn.mockReset();
});

describe("ISS-6886: installed schema-v1 desktops keep syncing", () => {
  it("accepts a v1 batch and preserves the declared version", () => {
    const result = parseDesktopAgentSessionsPayload(
      batchAtVersion(AGENT_SESSION_SYNC_SCHEMA_VERSION_V1)
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.payload.schemaVersion).toBe(
      AGENT_SESSION_SYNC_SCHEMA_VERSION_V1
    );
    expect(result.payload.batchId).toBe("7bf9fe88-9a77-471d-a0ce-2b14a7fd5f4a");
    expect(result.payload.syncMode).toBe(AgentSessionSyncMode.Incremental);
    expect(result.payload.sessionCount).toBe(1);
  });

  it("maps a v1 event onto the v2 columnar shape, dropping turn text entirely", () => {
    const result = parseDesktopAgentSessionsPayload(
      batchAtVersion(AGENT_SESSION_SYNC_SCHEMA_VERSION_V1)
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    const [event] = result.payload.sessions[0].events;

    expect(event).toMatchObject({
      externalEventId: EXTERNAL_EVENT_ID,
      agentExternalId: "agent-1",
      eventType: "tool_use",
      toolName: "Bash",
      createdAt: "2026-05-20T17:02:00.000Z",
    });
    expect(event).not.toHaveProperty("summary");
    expect(event).not.toHaveProperty("data");
    expect(Object.keys(event).sort()).toEqual([
      "agentExternalId",
      "createdAt",
      "eventType",
      "externalEventId",
      "toolName",
    ]);
  });

  it("leaves post-v1 optional fields omitted rather than null", () => {
    const result = parseDesktopAgentSessionsPayload(
      batchAtVersion(AGENT_SESSION_SYNC_SCHEMA_VERSION_V1)
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.payload).not.toHaveProperty("encoding");
    expect(result.payload).not.toHaveProperty("wantsAcceptedSessionIds");
    const [session] = result.payload.sessions;
    expect(session).not.toHaveProperty("tokenEvents");
    expect(session).not.toHaveProperty("components");
    expect(session).not.toHaveProperty("endsWithError");
    expect(session).not.toHaveProperty("deviceTimeZone");
  });

  it("still accepts the current version unchanged", () => {
    const result = parseDesktopAgentSessionsPayload(
      batchAtVersion(AGENT_SESSION_SYNC_SCHEMA_VERSION)
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.payload.schemaVersion).toBe(
      AGENT_SESSION_SYNC_SCHEMA_VERSION
    );
    expect(result.payload.sessions[0].externalSessionId).toBe(
      EXTERNAL_SESSION_ID
    );
    expect(result.payload.sessions[0].events[0]).not.toHaveProperty("summary");
  });

  it("keeps accepting every version an installed client can still be stamping", () => {
    expect([...ACCEPTED_AGENT_SESSION_SYNC_SCHEMA_VERSIONS]).toEqual([1, 2]);
    expect(parseDesktopAgentSessionsPayload(batchAtVersion(1)).ok).toBe(true);
    expect(parseDesktopAgentSessionsPayload(batchAtVersion(2)).ok).toBe(true);
  });

  it("fails closed on a version this build has never seen", () => {
    for (const unknownVersion of [0, 3, 99]) {
      const result = parseDesktopAgentSessionsPayload(
        batchAtVersion(unknownVersion)
      );
      expect(result.ok).toBe(false);
      if (result.ok) {
        return;
      }
      expect(result.reason).toBe("schema_version_invalid");
    }
  });
});

describe("ISS-6886: the v1 batch reaches the persistence call", () => {
  it("persists a v1 batch through the production handler", async () => {
    const upsertBatch = upsertBatchMock([EXTERNAL_SESSION_ID]);

    const ack = await handleDesktopAgentSessionsEvent(
      batchAtVersion(AGENT_SESSION_SYNC_SCHEMA_VERSION_V1),
      baseContext,
      {
        upsertBatch,
      }
    );

    expect(ack.accepted).toBe(true);
    expect(upsertBatch).toHaveBeenCalledTimes(1);
    const [, forwardedPayload] = upsertBatch.mock.calls[0];
    expect(forwardedPayload.schemaVersion).toBe(
      AGENT_SESSION_SYNC_SCHEMA_VERSION_V1
    );
    expect(forwardedPayload.sessions[0].externalSessionId).toBe(
      EXTERNAL_SESSION_ID
    );
    expect(forwardedPayload.sessions[0].events[0]).not.toHaveProperty(
      "summary"
    );
  });

  it("rejects an unknown version at the handler with a validation ack", async () => {
    const upsertBatch = upsertBatchMock([EXTERNAL_SESSION_ID]);

    const ack = await handleDesktopAgentSessionsEvent(
      batchAtVersion(99),
      baseContext,
      {
        upsertBatch,
      }
    );

    expect(ack).toEqual({
      accepted: false,
      reason: DesktopAgentSessionsAckReason.ValidationFailed,
      detail: "schema_version_invalid",
    });
    expect(upsertBatch).not.toHaveBeenCalled();
  });
});
