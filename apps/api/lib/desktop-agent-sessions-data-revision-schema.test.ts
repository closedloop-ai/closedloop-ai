import {
  AgentSessionSyncMode,
  MAX_SUPPORTED_DATA_REVISION,
} from "@repo/api/src/types/agent-session";
import { describe, expect, it } from "vitest";
import { parseDesktopAgentSessionsPayload } from "./desktop-agent-sessions-schema";

const AGENT_SESSION_SYNC_SCHEMA_VERSION = 2 as const;

const POSTGRES_INT_MAX = 2_147_483_647;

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

describe("desktop sync schema — dataRevision bound (FEA-3595)", () => {
  it("round-trips a real desktop revision intact", () => {
    const parsed = parseDesktopAgentSessionsPayload(
      buildPayload({ dataRevision: 50 })
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.payload.sessions[0].dataRevision).toBe(50);
    }
  });

  it("preserves omission for an older desktop build that sends no revision", () => {
    const parsed = parseDesktopAgentSessionsPayload(buildPayload({}));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.payload.sessions[0].dataRevision).toBeUndefined();
    }
  });

  it("accepts a revision exactly at the supported ceiling", () => {
    const parsed = parseDesktopAgentSessionsPayload(
      buildPayload({ dataRevision: MAX_SUPPORTED_DATA_REVISION })
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.payload.sessions[0].dataRevision).toBe(
        MAX_SUPPORTED_DATA_REVISION
      );
    }
  });

  it("carries a too-new revision intact — held at the apply, never a batch 400", () => {
    const parsed = parseDesktopAgentSessionsPayload(
      buildPayload({ dataRevision: MAX_SUPPORTED_DATA_REVISION + 1 })
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.payload.sessions[0].dataRevision).toBe(
        MAX_SUPPORTED_DATA_REVISION + 1
      );
    }
  });

  it("carries the int4-max poison value — the apply keeps it off the high-water mark", () => {
    const parsed = parseDesktopAgentSessionsPayload(
      buildPayload({ dataRevision: POSTGRES_INT_MAX })
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.payload.sessions[0].dataRevision).toBe(POSTGRES_INT_MAX);
    }
  });

  it("keeps the ceiling clear of any reachable real revision", () => {
    expect(MAX_SUPPORTED_DATA_REVISION).toBeGreaterThan(1000);
    expect(MAX_SUPPORTED_DATA_REVISION).toBeLessThan(POSTGRES_INT_MAX);
  });

  it("carries both desktop sentinels intact — the apply folds 0 and holds -1", () => {
    for (const sentinel of [0, -1]) {
      const parsed = parseDesktopAgentSessionsPayload(
        buildPayload({ dataRevision: sentinel })
      );
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.payload.sessions[0].dataRevision).toBe(sentinel);
      }
    }
  });
});
