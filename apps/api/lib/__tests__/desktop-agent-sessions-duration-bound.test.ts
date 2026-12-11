import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
} from "@repo/api/src/types/agent-session";
import { TRACE_DURATION_MAX_CHARS } from "@repo/api/src/utils/trace-duration";
import { describe, expect, it } from "vitest";
import { parseDesktopAgentSessionsPayload } from "../desktop-agent-sessions-schema";

const validPayload = {
  schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
  batchId: "7bf9fe88-9a77-471d-a0ce-2b14a7fd5f4a",
  syncMode: AgentSessionSyncMode.Incremental,
  sessionCount: 1,
  sessions: [
    {
      externalSessionId: "sess-1",
      name: "Session One",
      status: "active",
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
      events: [],
      tokenUsageByModel: [],
    },
  ],
};

function parseWithSessionFields(fields: Record<string, unknown>) {
  return parseDesktopAgentSessionsPayload({
    ...validPayload,
    sessions: [{ ...validPayload.sessions[0], ...fields }],
  });
}

describe("ISS-4675 duration-field ingest bound", () => {
  it("rejects an over-long duration string before it can be stored and bulk-read", () => {
    const overLong = "9".repeat(TRACE_DURATION_MAX_CHARS + 1);

    expect(parseWithSessionFields({ wallClock: overLong }).ok).toBe(false);
    expect(parseWithSessionFields({ activeAgent: overLong }).ok).toBe(false);
    expect(parseWithSessionFields({ waitingUser: overLong }).ok).toBe(false);
  });

  it("still accepts every duration value a real producer emits, including the legacy idle suffix", () => {
    const result = parseWithSessionFields({
      wallClock: "2d 4h",
      activeAgent: "4h 54m",
      waitingUser: "41s idle",
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.payload.sessions[0]).toMatchObject({
        wallClock: "2d 4h",
        activeAgent: "4h 54m",
        waitingUser: "41s idle",
      });
    }
  });

  it("keeps omission distinct from an explicit clear", () => {
    const cleared = parseWithSessionFields({ wallClock: null });

    expect(cleared.ok).toBe(true);
    if (cleared.ok) {
      expect(cleared.payload.sessions[0]).toMatchObject({ wallClock: null });
      expect(cleared.payload.sessions[0]).not.toHaveProperty("activeAgent");
    }
    const blank = parseWithSessionFields({ wallClock: "  " });
    expect(blank.ok).toBe(true);
    if (blank.ok) {
      expect(blank.payload.sessions[0]).toMatchObject({ wallClock: null });
    }
  });
});
