import assert from "node:assert/strict";
import {
  SYNC_DECOMPRESSED_BYTE_CEILING,
  SYNC_DECOMPRESSED_CHUNK_TARGET_BYTES,
} from "@repo/api/src/types/agent-session-sync-limits";
import { describe, it } from "vitest";
import { prepareAgentSessionPayload } from "../src/main/agent-sync/agent-session-sync-payload.js";

describe("ISS-5992: decompressed-size skew margin", () => {
  it("keeps the producer target at or below the server ceiling", () => {
    assert.ok(
      SYNC_DECOMPRESSED_CHUNK_TARGET_BYTES <= SYNC_DECOMPRESSED_BYTE_CEILING,
      "the desktop must never chunk to a larger size than the server accepts"
    );
  });

  it("leaves headroom rather than sitting exactly on the ceiling", () => {
    assert.ok(
      SYNC_DECOMPRESSED_CHUNK_TARGET_BYTES < SYNC_DECOMPRESSED_BYTE_CEILING,
      "collapsing the two constants removes the deploy-skew margin"
    );
  });

  it("chunks a payload against the producer target, not the raised ceiling", () => {
    const between = Math.floor(
      (SYNC_DECOMPRESSED_CHUNK_TARGET_BYTES + SYNC_DECOMPRESSED_BYTE_CEILING) /
        2
    );
    const session = {
      externalSessionId: "iss-5992-oversized",
      name: "Oversized session",
      status: "active",
      harness: "claude",
      cwd: "/tmp/wt",
      model: "claude-opus-4",
      startedAt: "2026-06-10T10:00:00.000Z",
      updatedAt: "2026-06-10T11:00:00.000Z",
      agents: [],
      tokenUsageByModel: [],
      events: [
        {
          externalEventId: "e1",
          eventType: "PostToolUse",
          createdAt: "2026-07-10T00:00:00.000Z",
          toolName: "a".repeat(between),
        },
      ],
    } as unknown as Parameters<typeof prepareAgentSessionPayload>[0];

    const prepared = prepareAgentSessionPayload(session, 256 * 1024);

    assert.notEqual(
      prepared.kind,
      "session",
      "a session larger than the producer target must not ship whole"
    );
  });
});
