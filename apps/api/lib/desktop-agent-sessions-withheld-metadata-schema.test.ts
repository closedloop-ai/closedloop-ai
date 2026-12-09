import { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import {
  MAX_METADATA_KEYS,
  MAX_METADATA_STRING_CHARS,
} from "@repo/lib/agent-sessions/metadata-preview";
import { describe, expect, it } from "vitest";
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  parseDesktopAgentSessionsPayload,
} from "./desktop-agent-sessions-schema";

function buildPayload(session: Record<string, unknown>): unknown {
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "00000000-0000-4000-8000-000000000003",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: 1,
    sessions: [
      {
        externalSessionId: "sess-withheld",
        status: "active",
        startedAt: "2026-08-10T10:00:00.000Z",
        updatedAt: "2026-08-10T11:00:00.000Z",
        agents: [],
        events: [],
        tokenUsageByModel: [],
        metadata: { entrypoint: "cli" },
        ...session,
      },
    ],
  };
}

function parsedSession(session: Record<string, unknown>) {
  const parsed = parseDesktopAgentSessionsPayload(buildPayload(session));
  if (!parsed.ok) {
    throw new Error(
      "the ingest schema rejected the payload; it must accept the session and drop only the hint"
    );
  }
  return parsed.payload.sessions[0];
}

describe("metadataWithheldKeys on the sync wire (ISS-8641 / ISS-8714)", () => {
  it("preserves a declaration a new desktop sends", () => {
    expect(
      parsedSession({ metadataWithheldKeys: ["usageExtras", "permissionMode"] })
        .metadataWithheldKeys
    ).toEqual(["usageExtras", "permissionMode"]);
  });

  it("parses an older build's payload that omits the field", () => {
    const session = parsedSession({});
    expect(session.metadataWithheldKeys).toBeUndefined();
    expect(Object.hasOwn(session, "metadataWithheldKeys")).toBe(false);
  });

  it("accepts the session but drops a list past the key cap", () => {
    const session = parsedSession({
      metadataWithheldKeys: Array.from(
        { length: MAX_METADATA_KEYS + 1 },
        (_, index) => `k${index}`
      ),
    });

    expect(session.metadataWithheldKeys).toBeUndefined();
    expect(session.externalSessionId).toBe("sess-withheld");
  });

  it("keeps a key name longer than the string-VALUE cap, because the compactor retains one", () => {
    const longKey = "a".repeat(MAX_METADATA_STRING_CHARS + 1);
    const session = parsedSession({
      metadataWithheldKeys: [longKey, "usageExtras"],
    });

    expect(session.metadataWithheldKeys).toEqual([longKey, "usageExtras"]);
    expect(session.externalSessionId).toBe("sess-withheld");
  });

  it("keeps an empty-string key, which is a real metadata key the compactor retains", () => {
    const session = parsedSession({ metadataWithheldKeys: [""] });

    expect(session.metadataWithheldKeys).toEqual([""]);
  });

  it("accepts the session but drops a list whose elements are not strings", () => {
    const session = parsedSession({
      metadataWithheldKeys: [{ key: "usageExtras" }, 7],
    });

    expect(session.metadataWithheldKeys).toBeUndefined();
    expect(session.externalSessionId).toBe("sess-withheld");
  });

  it("accepts the session but drops a value that is not an array at all", () => {
    const session = parsedSession({ metadataWithheldKeys: "usageExtras" });

    expect(session.metadataWithheldKeys).toBeUndefined();
    expect(session.externalSessionId).toBe("sess-withheld");
  });
});
