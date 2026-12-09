import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
} from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { describe, expect, it } from "vitest";
import { parseDesktopAgentSessionsPayload } from "./desktop-agent-sessions-schema";

function payloadWithSession(session: Record<string, unknown>) {
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "0199e7a2-0000-4000-a000-000000007229",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: 1,
    sessions: [
      {
        externalSessionId: "iss-7229-session",
        name: "iss-7229-session",
        status: SESSION_STATUS.INACTIVE,
        startedAt: "2026-09-01T12:00:00.000Z",
        updatedAt: "2026-09-01T12:00:00.000Z",
        agents: [],
        events: [],
        tokenUsageByModel: [],
        ...session,
      },
    ],
  };
}

function parsedSession(session: Record<string, unknown>) {
  const parsed = parseDesktopAgentSessionsPayload(payloadWithSession(session));
  if (!parsed.ok) {
    throw new Error(`expected the payload to parse: ${parsed.reason}`);
  }
  if (parsed.kind !== "batch") {
    throw new Error(`expected a batch payload, got ${parsed.kind}`);
  }
  return parsed.payload.sessions[0] as Record<string, unknown>;
}

function refusalReason(session: Record<string, unknown>): string | null {
  const parsed = parseDesktopAgentSessionsPayload(payloadWithSession(session));
  return parsed.ok ? null : parsed.reason;
}

function parsedBatchWithOneCostAt(
  count: number,
  badIndex: number,
  costUsd: unknown
) {
  const sessions = Array.from({ length: count }, (_, index) => ({
    externalSessionId: `iss-7229-session-${index}`,
    name: `iss-7229-session-${index}`,
    status: SESSION_STATUS.INACTIVE,
    startedAt: "2026-09-01T12:00:00.000Z",
    updatedAt: "2026-09-01T12:00:00.000Z",
    agents: [],
    events: [],
    tokenUsageByModel: [],
    ...(index === badIndex ? { authoritativeCostUsd: costUsd } : {}),
  }));
  return parseDesktopAgentSessionsPayload({
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "0199e7a2-0000-4000-a000-000000007230",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: sessions.length,
    sessions,
  });
}

describe("authoritativeCostUsd wire contract (ISS-7229)", () => {
  it("carries a reported figure through", () => {
    expect(parsedSession({ authoritativeCostUsd: 1502.1 })).toMatchObject({
      authoritativeCostUsd: 1502.1,
    });
  });

  it("carries a reported ZERO through as a value, not an absence", () => {
    expect(parsedSession({ authoritativeCostUsd: 0 })).toMatchObject({
      authoritativeCostUsd: 0,
    });
  });

  it("accepts a payload that omits the field, and leaves the key absent", () => {
    expect(parsedSession({})).not.toHaveProperty("authoritativeCostUsd");
  });

  it("REFUSES an explicit null rather than accepting a silent clear", () => {
    expect(refusalReason({ authoritativeCostUsd: null })).toContain(
      "authoritativeCostUsd"
    );
  });

  it("REFUSES a negative figure", () => {
    expect(refusalReason({ authoritativeCostUsd: -1 })).toContain(
      "authoritativeCostUsd"
    );
  });

  it("REFUSES a non-finite figure", () => {
    expect(
      refusalReason({ authoritativeCostUsd: Number.POSITIVE_INFINITY })
    ).toContain("authoritativeCostUsd");
  });

  it("drops an UNSTORABLE figure without failing the field", () => {
    expect(
      parsedSession({ authoritativeCostUsd: 1e9 }).authoritativeCostUsd
    ).toBeUndefined();
  });

  it("lets the other 199 sessions in the batch land beside the dropped one", () => {
    const parsed = parsedBatchWithOneCostAt(200, 137, 1e9);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok || parsed.kind !== "batch") {
      throw new Error("expected the batch to parse");
    }
    expect(parsed.payload.sessions).toHaveLength(200);
    expect(parsed.payload.sessions[137]?.authoritativeCostUsd).toBeUndefined();
    expect(parsed.payload.sessions[137]?.externalSessionId).toBe(
      "iss-7229-session-137"
    );
  });

  it("still fails the WHOLE batch on a null, which is the refusal that must stay loud", () => {
    const parsed = parsedBatchWithOneCostAt(200, 137, null);
    expect(parsed.ok).toBe(false);
  });
});
