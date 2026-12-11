import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
} from "@repo/api/src/types/agent-session";
import type { SessionSpan } from "@repo/api/src/types/session-trace-shape";
import { describe, expect, it } from "vitest";
import { parseDesktopAgentSessionsPayload } from "./desktop-agent-sessions-schema";
import { sessionSpanSchema } from "./desktop-agent-sessions-trace-schema";

const EXTENT_START_MS = Date.UTC(2026, 5, 10, 10, 12, 0);
const EXTENT_END_MS = Date.UTC(2026, 5, 10, 10, 47, 0);

const SESSION_SPAN_WIRE_KEYS: Record<keyof SessionSpan, unknown> =
  sessionSpanSchema.shape;

function buildPayload(span: Record<string, unknown>): unknown {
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
        span: { first: "0:00", last: "0:35", ...span },
      },
    ],
  };
}

function parseSpan(span: Record<string, unknown>) {
  const parsed = parseDesktopAgentSessionsPayload(buildPayload(span));
  if (!parsed.ok) {
    throw new Error(`payload did not parse: ${JSON.stringify(parsed)}`);
  }
  return parsed.payload.sessions[0].span;
}

describe("desktop sync schema — session-span activity extent (ISS-5850)", () => {
  it("carries the producer's measured extent through the ingress unchanged", () => {
    const span = parseSpan({
      startMs: EXTENT_START_MS,
      endMs: EXTENT_END_MS,
    });

    expect(span?.startMs).toBe(EXTENT_START_MS);
    expect(span?.endMs).toBe(EXTENT_END_MS);
  });

  it("preserves OMISSION for a desktop build that predates the extent", () => {
    const span = parseSpan({});

    expect(span).toBeDefined();
    expect(Object.hasOwn(span ?? {}, "startMs")).toBe(false);
    expect(Object.hasOwn(span ?? {}, "endMs")).toBe(false);
    expect(span?.first).toBe("0:00");
  });

  it("accepts a span carrying only one of the two bounds", () => {
    const span = parseSpan({ startMs: EXTENT_START_MS });

    expect(span?.startMs).toBe(EXTENT_START_MS);
    expect(Object.hasOwn(span ?? {}, "endMs")).toBe(false);
  });

  it("rejects a non-finite extent bound rather than storing it", () => {
    const parsed = parseDesktopAgentSessionsPayload(
      buildPayload({
        startMs: Number.POSITIVE_INFINITY,
        endMs: EXTENT_END_MS,
      })
    );

    expect(parsed.ok).toBe(false);
  });

  it("declares a schema entry for every wire field of the span shape", () => {
    expect(Object.keys(SESSION_SPAN_WIRE_KEYS)).toEqual(
      expect.arrayContaining(["startMs", "endMs"])
    );
  });
});
