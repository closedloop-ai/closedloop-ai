import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type SyncedAgentSession,
} from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { describe, expect, it } from "vitest";
import { operationEvidence } from "@/__tests__/support/agent-sessions/attribution/operation-evidence.test-helpers";
import { withoutAttributionEvidence } from "./attribution-evidence-payload";

describe("withoutAttributionEvidence", () => {
  it("strips page 0 and a later page of the operation evidence (ISS-14508)", () => {
    const session: SyncedAgentSession = {
      externalSessionId: "iss14508-flag-off",
      status: SESSION_STATUS.INACTIVE,
      cwd: "/tmp/iss14508",
      startedAt: "2026-11-20T00:00:00.000Z",
      updatedAt: "2026-11-20T01:00:00.000Z",
      agents: [],
      events: [],
      tokenUsageByModel: [],
      operationEvidence: {
        ...operationEvidence([]),
        page: { index: 0, total: 2 },
      },
      operationEvidenceContinuation: {
        ...operationEvidence([]),
        page: { index: 1, total: 2 },
      },
    };

    const [stripped] = withoutAttributionEvidence({
      schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
      batchId: crypto.randomUUID(),
      syncMode: AgentSessionSyncMode.Incremental,
      sessionCount: 1,
      sessions: [session],
    }).sessions;

    expect(stripped).not.toHaveProperty("operationEvidence");
    expect(stripped).not.toHaveProperty("operationEvidenceContinuation");
    expect(stripped?.externalSessionId).toBe(session.externalSessionId);
  });
});
