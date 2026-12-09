import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
} from "@repo/api/src/types/agent-session";
import {
  DATA_SYNC_LEVELS,
  DataSyncLevel,
} from "@repo/api/src/types/data-sync-level";
import { describe, expect, it } from "vitest";
import { parseDesktopAgentSessionsPayload } from "./desktop-agent-sessions-schema";

function basePayload(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "5c2f0e5a-3c1e-4a4b-9f4e-0c9d1b7a2e31",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: 0,
    sessions: [],
    ...overrides,
  };
}

describe("ISS-7516 batch dataSyncLevel (additive + skew-safe)", () => {
  it.each(DATA_SYNC_LEVELS)(
    "preserves the level %s through the boundary instead of stripping it",
    (level) => {
      const result = parseDesktopAgentSessionsPayload(
        basePayload({ dataSyncLevel: level })
      );

      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.payload.dataSyncLevel).toBe(level);
      }
    }
  );

  it("accepts a batch that omits the level, and reports it as absent", () => {
    const result = parseDesktopAgentSessionsPayload(basePayload());

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.payload.dataSyncLevel).toBeUndefined();
    }
  });

  it("rejects a level outside the contract", () => {
    const result = parseDesktopAgentSessionsPayload(
      basePayload({ dataSyncLevel: "transcripts-only" })
    );

    expect(result.ok).toBe(false);
  });

  it("does not accept the legacy observability-tier spelling", () => {
    const result = parseDesktopAgentSessionsPayload(
      basePayload({ dataSyncLevel: "local" })
    );

    expect(result.ok).toBe(false);
    expect(
      parseDesktopAgentSessionsPayload(
        basePayload({ dataSyncLevel: DataSyncLevel.Off })
      ).ok
    ).toBe(true);
  });
});
