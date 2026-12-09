import type { SyncedAgentSessionAnalytics } from "@repo/api/src/types/agent-session";
import { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  parseDesktopAgentSessionsPayload,
  type syncedAgentSessionAnalyticsSchema,
} from "./desktop-agent-sessions-schema";

const AGENT_SESSION_SYNC_SCHEMA_VERSION = 2 as const;

type ParsedAnalyticsCost = z.infer<
  typeof syncedAgentSessionAnalyticsSchema
>["estimatedCostUsd"];

const PRODUCER_COST_VALUES: ParsedAnalyticsCost[] = [
  9.99,
  0,
  null,
  undefined,
] satisfies SyncedAgentSessionAnalytics["estimatedCostUsd"][];

function buildAnalytics(extras: Record<string, unknown>): unknown {
  return {
    isHuman: true,
    humanTurns: 2,
    agentTurns: 3,
    eventCount: 5,
    toolInvocations: 1,
    errorEvents: 0,
    inputTokens: 100,
    outputTokens: 200,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    ...extras,
  };
}

function buildSession(
  externalSessionId: string,
  analyticsExtras: Record<string, unknown>
): unknown {
  return {
    externalSessionId,
    status: "active",
    startedAt: "2026-08-23T10:00:00.000Z",
    updatedAt: "2026-08-23T11:00:00.000Z",
    agents: [],
    events: [],
    tokenUsageByModel: [],
    sessionAnalytics: buildAnalytics(analyticsExtras),
  };
}

function buildPayload(sessions: readonly unknown[]): unknown {
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "00000000-0000-4000-8000-000000000001",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: sessions.length,
    sessions,
  };
}

describe("desktop sync schema — null whole-session cost (ISS-7813)", () => {
  it("round-trips an unpriced session's null cost as null", () => {
    const parsed = parseDesktopAgentSessionsPayload(
      buildPayload([buildSession("sess-1", { estimatedCostUsd: null })])
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(
        parsed.payload.sessions[0].sessionAnalytics?.estimatedCostUsd
      ).toBeNull();
    }
  });

  it("round-trips a priced session's cost intact", () => {
    const parsed = parseDesktopAgentSessionsPayload(
      buildPayload([buildSession("sess-1", { estimatedCostUsd: 9.99 })])
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(
        parsed.payload.sessions[0].sessionAnalytics?.estimatedCostUsd
      ).toBe(9.99);
    }
  });

  it("preserves omission for a desktop build predating this ticket", () => {
    const parsed = parseDesktopAgentSessionsPayload(
      buildPayload([buildSession("sess-1", {})])
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(
        parsed.payload.sessions[0].sessionAnalytics?.estimatedCostUsd
      ).toBeUndefined();
    }
  });

  it("accepts a real $0.00 cost, which is a different fact from null", () => {
    const parsed = parseDesktopAgentSessionsPayload(
      buildPayload([buildSession("sess-1", { estimatedCostUsd: 0 })])
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(
        parsed.payload.sessions[0].sessionAnalytics?.estimatedCostUsd
      ).toBe(0);
    }
  });

  it("lets one unpriced session through WITHOUT rejecting the rest of the batch", () => {
    const parsed = parseDesktopAgentSessionsPayload(
      buildPayload([
        buildSession("sess-priced", { estimatedCostUsd: 4.5 }),
        buildSession("sess-unpriced", { estimatedCostUsd: null }),
        buildSession("sess-also-priced", { estimatedCostUsd: 1.25 }),
      ])
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.payload.sessions).toHaveLength(3);
      expect(
        parsed.payload.sessions.map(
          (session) => session.sessionAnalytics?.estimatedCostUsd
        )
      ).toEqual([4.5, null, 1.25]);
    }
  });

  it("accepts every value the producer type can emit", () => {
    for (const estimatedCostUsd of PRODUCER_COST_VALUES) {
      const parsed = parseDesktopAgentSessionsPayload(
        buildPayload([buildSession("sess-1", { estimatedCostUsd })])
      );
      expect(parsed.ok).toBe(true);
    }
  });

  it("still rejects a negative cost", () => {
    const parsed = parseDesktopAgentSessionsPayload(
      buildPayload([buildSession("sess-1", { estimatedCostUsd: -1 })])
    );
    expect(parsed.ok).toBe(false);
  });

  it("still rejects a non-finite cost", () => {
    const parsed = parseDesktopAgentSessionsPayload(
      buildPayload([
        buildSession("sess-1", { estimatedCostUsd: Number.POSITIVE_INFINITY }),
      ])
    );
    expect(parsed.ok).toBe(false);
  });
});
