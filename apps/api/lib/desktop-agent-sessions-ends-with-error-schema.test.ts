import { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import { describe, expect, it } from "vitest";
import { parseDesktopAgentSessionsPayload } from "./desktop-agent-sessions-schema";

const AGENT_SESSION_SYNC_SCHEMA_VERSION = 2 as const;

function buildPayload(sessionExtras: Record<string, unknown>): unknown {
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "00000000-0000-4000-8000-000000000001",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: 1,
    sessions: [
      {
        externalSessionId: "sess-1",
        status: "active",
        startedAt: "2026-06-10T10:00:00.000Z",
        updatedAt: "2026-06-10T11:00:00.000Z",
        agents: [],
        events: [],
        tokenUsageByModel: [],
        ...sessionExtras,
      },
    ],
  };
}

describe("desktop sync schema — endsWithError (ISS-4586)", () => {
  it("round-trips true intact", () => {
    const parsed = parseDesktopAgentSessionsPayload(
      buildPayload({ endsWithError: true })
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.payload.sessions[0].endsWithError).toBe(true);
    }
  });

  it("round-trips false intact (a not-error terminal run)", () => {
    const parsed = parseDesktopAgentSessionsPayload(
      buildPayload({ endsWithError: false })
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.payload.sessions[0].endsWithError).toBe(false);
    }
  });

  it("carries an explicit null through", () => {
    const parsed = parseDesktopAgentSessionsPayload(
      buildPayload({ endsWithError: null })
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.payload.sessions[0].endsWithError).toBeNull();
    }
  });

  it("preserves omission for an older desktop build that sends nothing", () => {
    const parsed = parseDesktopAgentSessionsPayload(buildPayload({}));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.payload.sessions[0].endsWithError).toBeUndefined();
    }
  });

  it("rejects a non-boolean endsWithError", () => {
    const parsed = parseDesktopAgentSessionsPayload(
      buildPayload({ endsWithError: "yes" })
    );
    expect(parsed.ok).toBe(false);
  });
});
