import assert from "node:assert/strict";
import {
  AGENT_TURN_TIMESTAMPS_METADATA_KEY,
  MAX_METADATA_AGENT_TURN_TIMESTAMPS,
} from "@repo/lib/agent-sessions/agent-turn-timestamps.js";
import {
  HUMAN_TURN_TIMESTAMPS_METADATA_KEY,
  MAX_METADATA_HUMAN_TURN_TIMESTAMPS,
} from "@repo/lib/agent-sessions/human-turn-timestamps.js";
import { MetadataContentPolicy } from "@repo/lib/agent-sessions/metadata-preview.js";
import { describe, test } from "vitest";
import { SESSION_PAYLOAD_BYTE_CAP } from "../src/main/agent-sync/agent-session-sync-backoff-policy.js";
import { CHUNK_MARKER_SIZE_RESERVE } from "../src/main/agent-sync/agent-session-sync-chunk-packer.js";
import type {
  SyncedAgentSession,
  SyncedAgentSessionTokenEvent,
} from "../src/main/agent-sync/agent-session-sync-contract.js";
import { maxSessionPayloadBytesForBatch } from "../src/main/agent-sync/agent-session-sync-envelope-reserve.js";
import {
  chunkOversizedSession,
  estimateSessionPayloadBytes,
  prepareAgentSessionPayload,
  sanitizeSessionForSync,
} from "../src/main/agent-sync/agent-session-sync-payload.js";

function buildSession(
  overrides: Partial<SyncedAgentSession> = {}
): SyncedAgentSession {
  return {
    externalSessionId: "sess-chunk",
    name: "Chunk session",
    status: "active",
    harness: "claude",
    cwd: "/tmp/wt",
    model: "claude-opus-4",
    startedAt: "2026-06-10T10:00:00.000Z",
    updatedAt: "2026-06-10T11:00:00.000Z",
    agents: [],
    events: [],
    tokenUsageByModel: [],
    ...overrides,
  };
}

function buildEvents(count: number): SyncedAgentSession["events"] {
  return Array.from({ length: count }, (_, i) => ({
    externalEventId: `evt-${i}`,
    eventType: "ToolUse",
    toolName: "Read",
    createdAt: "2026-06-10T10:30:00.000Z",
  }));
}

function buildTokenEvents(count: number): SyncedAgentSessionTokenEvent[] {
  return Array.from({ length: count }, (_, i) => ({
    externalEventId: `tok-${i}`,
    model: "claude-opus-4",
    inputTokens: 100 + i,
    outputTokens: 200 + i,
    cacheReadTokens: 300 + i,
    cacheWriteTokens: 400 + i,
    estimatedCostUsd: 0.01 * i,
    createdAt: "2026-06-10T10:31:00.000Z",
  }));
}

describe("chunkOversizedSession (FEA-2730)", () => {
  test("event-only sessions keep the pre-FEA-2730 shape (no tokenEvents key)", () => {
    const session = buildSession({ events: buildEvents(30) });
    const maxBytes = estimateSessionPayloadBytes(buildSession()) + 400;

    const chunks = chunkOversizedSession(session, maxBytes);

    assert.ok(chunks.length > 1, "expected multiple chunks");
    for (const chunk of chunks) {
      assert.ok(estimateSessionPayloadBytes(chunk) <= maxBytes);

      assert.equal(chunk.tokenEvents, undefined);
    }
    const seen = chunks.flatMap((chunk) =>
      chunk.events.map((event) => event.externalEventId)
    );
    assert.deepEqual(
      seen,
      buildEvents(30).map((event) => event.externalEventId)
    );
  });

  test("co-paginates events and tokenEvents into disjoint chunks", () => {
    const session = buildSession({
      events: buildEvents(24),
      tokenEvents: buildTokenEvents(24),
    });
    const maxBytes = estimateSessionPayloadBytes(buildSession()) + 500;

    const chunks = chunkOversizedSession(session, maxBytes);

    assert.ok(chunks.length > 1, "expected multiple chunks");
    for (const chunk of chunks) {
      assert.ok(
        estimateSessionPayloadBytes(chunk) <= maxBytes,
        "each chunk stays within the cap"
      );

      const hasEvents = chunk.events.length > 0;
      const hasTokenEvents = (chunk.tokenEvents?.length ?? 0) > 0;
      assert.ok(
        !(hasEvents && hasTokenEvents),
        "a chunk carries events XOR tokenEvents, never both"
      );
    }

    const eventIds = chunks.flatMap((chunk) =>
      chunk.events.map((event) => event.externalEventId)
    );
    const tokenEventIds = chunks.flatMap((chunk) =>
      (chunk.tokenEvents ?? []).map((event) => event.externalEventId)
    );

    assert.deepEqual(
      eventIds,
      buildEvents(24).map((e) => e.externalEventId)
    );
    assert.deepEqual(
      tokenEventIds,
      buildTokenEvents(24).map((e) => e.externalEventId)
    );
  });

  test("degrades to a metadata chunk instead of dead-lettering when token events can't be paginated", () => {
    // The packer sizes every chunk with the worst-case marker reserve
    // (FEA-3788), so measure the base with that reserve — a cap sized off a
    // narrower marker would (correctly) dead-letter because no chunk fits.
    const base = estimateSessionPayloadBytes({
      ...buildSession(),
      events: [],
      tokenEvents: [],
      chunk: CHUNK_MARKER_SIZE_RESERVE,
    });

    const maxBytes = base + 10;
    const session = buildSession({ tokenEvents: buildTokenEvents(1) });

    const chunks = chunkOversizedSession(session, maxBytes);

    assert.equal(
      chunks.length,
      1,
      "session core still syncs rather than dead-lettering"
    );
    assert.equal(chunks[0]?.events.length, 0);
    assert.deepEqual(chunks[0]?.tokenEvents, []);
  });

  test("ISS-9864: a session whose token events are ALL dropped ships no agentTurnTimestamps either (stated residual)", () => {
    const messages = Array.from({ length: 150 }, (_, i) => ({
      role: "assistant",
      timestamp: `2026-06-10T10:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}.000Z`,
    }));
    const session = buildSession({
      metadata: { messages } as SyncedAgentSession["metadata"],
      tokenEvents: buildTokenEvents(1),
    });

    const maxBytes =
      estimateSessionPayloadBytes(
        sanitizeSessionForSync(session, MetadataContentPolicy.Retain)
      ) - 1;

    const prepared = prepareAgentSessionPayload(
      session,
      maxBytes,
      undefined,
      undefined,
      undefined,
      MetadataContentPolicy.Retain
    );

    assert.ok(prepared.kind === "chunked", "the token event forces a chunk");
    const shipped = prepared.firstChunk;
    assert.deepEqual(shipped.tokenEvents, []);
    assert.equal(
      (shipped.metadata as Record<string, unknown>)[
        AGENT_TURN_TIMESTAMPS_METADATA_KEY
      ],
      undefined
    );
  });

  test("paginates a tokenEvent-only session", () => {
    const session = buildSession({ tokenEvents: buildTokenEvents(30) });
    const maxBytes = estimateSessionPayloadBytes(buildSession()) + 500;

    const chunks = chunkOversizedSession(session, maxBytes);

    assert.ok(chunks.length > 1);
    for (const chunk of chunks) {
      assert.ok(estimateSessionPayloadBytes(chunk) <= maxBytes);
      assert.equal(chunk.events.length, 0);
    }
    const tokenEventIds = chunks.flatMap((chunk) =>
      (chunk.tokenEvents ?? []).map((event) => event.externalEventId)
    );
    assert.deepEqual(
      tokenEventIds,
      buildTokenEvents(30).map((e) => e.externalEventId)
    );
  });
});

describe("FEA-3788: chunk metadata makes a partial apply repairable", () => {
  test("stamps every chunk with a 0-based index and the total count", () => {
    const session = buildSession({ events: buildEvents(30) });
    const maxBytes = estimateSessionPayloadBytes(buildSession()) + 400;

    const chunks = chunkOversizedSession(session, maxBytes);

    assert.ok(chunks.length > 1, "expected multiple chunks");
    const total = chunks.length;
    chunks.forEach((chunk, index) => {
      assert.deepEqual(
        chunk.chunk,
        { index, total },
        `chunk ${index} must carry {index, total}`
      );
    });

    const last = chunks.at(-1);
    assert.equal(last?.chunk?.index, total - 1);
  });

  test("co-paginated event+tokenEvent chunks share one contiguous index sequence", () => {
    const session = buildSession({
      events: buildEvents(24),
      tokenEvents: buildTokenEvents(24),
    });
    const maxBytes = estimateSessionPayloadBytes(buildSession()) + 500;

    const chunks = chunkOversizedSession(session, maxBytes);

    assert.ok(chunks.length > 1, "expected multiple chunks");
    const total = chunks.length;

    assert.deepEqual(
      chunks.map((chunk) => chunk.chunk?.index),
      Array.from({ length: total }, (_, i) => i)
    );
    for (const chunk of chunks) {
      assert.equal(chunk.chunk?.total, total);
    }
  });

  test("prepareAgentSessionPayload preserves the chunk markers on first + remaining chunks", () => {
    const session = buildSession({ events: buildEvents(30) });
    const maxBytes = estimateSessionPayloadBytes(buildSession()) + 400;

    const prepared = prepareAgentSessionPayload(session, maxBytes);

    assert.equal(prepared.kind, "chunked");
    if (prepared.kind !== "chunked") {
      return;
    }
    const chunks = [prepared.firstChunk, ...prepared.remainingChunks];
    assert.equal(prepared.firstChunk.chunk?.index, 0);
    assert.equal(prepared.firstChunk.chunk?.total, prepared.chunkCount);
    chunks.forEach((chunk, index) => {
      assert.equal(chunk.chunk?.index, index);
      assert.equal(chunk.chunk?.total, prepared.chunkCount);
    });
  });

  test("every stamped chunk stays within the byte cap after the marker is written", () => {
    const session = buildSession({ events: buildEvents(60) });

    const maxBytes =
      estimateSessionPayloadBytes({
        ...buildSession(),
        chunk: CHUNK_MARKER_SIZE_RESERVE,
      }) + 120;

    const chunks = chunkOversizedSession(session, maxBytes);

    assert.ok(chunks.length > 1, "expected multiple chunks");
    for (const chunk of chunks) {
      assert.ok(
        chunk.chunk != null,
        "every chunk is stamped with a real marker"
      );
      assert.ok(
        estimateSessionPayloadBytes(chunk) <= maxBytes,
        `stamped chunk ${chunk.chunk?.index} must stay within the cap`
      );
    }

    const seen = chunks.flatMap((chunk) =>
      chunk.events.map((event) => event.externalEventId)
    );
    assert.deepEqual(
      seen,
      buildEvents(60).map((event) => event.externalEventId)
    );
  });

  test("an unchunked (whole-session) payload carries no chunk marker", () => {
    const session = buildSession({ events: buildEvents(2) });
    const prepared = prepareAgentSessionPayload(
      session,
      SESSION_PAYLOAD_BYTE_CAP
    );

    assert.equal(prepared.kind, "session");
    if (prepared.kind !== "session") {
      return;
    }
    assert.equal(prepared.session.chunk, undefined);
  });
});

describe("prepareAgentSessionPayload token-event routing (FEA-2730)", () => {
  test("routes an oversized session carrying tokenEvents through chunking", () => {
    const session = buildSession({
      events: buildEvents(6),
      tokenEvents: buildTokenEvents(6),
    });
    const maxBytes = estimateSessionPayloadBytes(buildSession()) + 500;

    const prepared = prepareAgentSessionPayload(session, maxBytes);

    assert.equal(prepared.kind, "chunked");
    if (prepared.kind !== "chunked") {
      return;
    }
    const chunks = [prepared.firstChunk, ...prepared.remainingChunks];
    const tokenEventIds = chunks
      .flatMap((chunk) =>
        (chunk.tokenEvents ?? []).map((event) => event.externalEventId)
      )
      .sort();
    assert.deepEqual(
      tokenEventIds,
      buildTokenEvents(6)
        .map((event) => event.externalEventId)
        .sort()
    );
  });
});

function buildComponentUsageItems(
  count: number
): NonNullable<SyncedAgentSession["components"]> {
  return Array.from({ length: count }, (_, i) => ({
    componentKind: "tool",
    componentKey: `tool-${i}`,
    invocations: i + 1,
    errorCount: 0,
  }));
}

describe("components[] in session payloads (T-10.9 / FEA-2923)", () => {
  test("components[] is included verbatim in a normal (non-oversized) session payload", () => {
    const components = buildComponentUsageItems(3);
    const session = buildSession({ components });

    const prepared = prepareAgentSessionPayload(
      session,
      estimateSessionPayloadBytes(buildSession()) + 10_000
    );

    assert.equal(prepared.kind, "session", "fits under the cap");
    if (prepared.kind !== "session") {
      return;
    }
    assert.deepEqual(prepared.session.components, components);
  });

  test("components[] ride every chunk of an oversized session (spread with session metadata)", () => {
    const components = buildComponentUsageItems(5);
    const session = buildSession({
      events: buildEvents(30),
      components,
    });

    const maxBytes =
      estimateSessionPayloadBytes(buildSession({ components })) + 400;

    const chunks = chunkOversizedSession(session, maxBytes);

    assert.ok(
      chunks.length > 1,
      "session is oversized — multiple chunks expected"
    );
    for (const chunk of chunks) {
      assert.deepEqual(
        chunk.components,
        components,
        "every chunk carries the full components[] array"
      );
    }
  });

  test("session without components[] produces no components key on the payload", () => {
    const session = buildSession({ events: buildEvents(2) });

    assert.equal("components" in session, false);

    const prepared = prepareAgentSessionPayload(
      session,
      estimateSessionPayloadBytes(buildSession()) + 10_000
    );

    assert.equal(prepared.kind, "session");
    if (prepared.kind !== "session") {
      return;
    }
    assert.equal(
      prepared.session.components,
      undefined,
      "components key absent when not provided"
    );
  });
});

describe("FEA-3672: long-conversation metadata stays under the payload cap", () => {
  test("100 near-cap human turns do not dead-letter the session", () => {
    const messages = Array.from({ length: 100 }, () => ({
      role: "user",
      timestamp: "2026-06-10T10:00:00.000Z",
      text: "w".repeat(2500),
    }));
    const session = buildSession({
      metadata: { messages } as SyncedAgentSession["metadata"],
    });
    const maxBytes = maxSessionPayloadBytesForBatch(SESSION_PAYLOAD_BYTE_CAP);

    const prepared = prepareAgentSessionPayload(
      session,
      maxBytes,
      undefined,
      undefined,
      undefined,
      MetadataContentPolicy.Retain
    );
    assert.notEqual(
      prepared.kind,
      "dead-letter",
      "aggregate text budget keeps metadata under the payload cap"
    );

    const sanitized = sanitizeSessionForSync(
      session,
      MetadataContentPolicy.Retain
    );
    const meta = sanitized.metadata as { messages: { text?: string }[] };
    const totalTextChars = meta.messages.reduce(
      (sum, m) => sum + (typeof m.text === "string" ? m.text.length : 0),
      0
    );
    assert.ok(
      totalTextChars <= 60_000 + 100 * 160,
      `summed preview text ${totalTextChars} must stay within the aggregate budget + floor`
    );

    assert.equal(meta.messages[0].text, "w".repeat(2500));

    for (const message of meta.messages) {
      assert.ok(
        typeof message.text === "string" && message.text.length >= 160,
        "every turn keeps at least the 160-char preview floor"
      );
    }
  });

  test("a full-cap humanTurnTimestamps array beside near-cap text does not dead-letter", () => {
    const messages = Array.from(
      { length: MAX_METADATA_HUMAN_TURN_TIMESTAMPS },
      (_, i) => ({
        role: "human",
        timestamp: `2026-06-10T10:00:00.${String(i).padStart(3, "0")}+05:30`,
        text: "w".repeat(2500),
      })
    );
    const session = buildSession({
      metadata: { messages } as SyncedAgentSession["metadata"],
    });
    const maxBytes = maxSessionPayloadBytesForBatch(SESSION_PAYLOAD_BYTE_CAP);

    const prepared = prepareAgentSessionPayload(
      session,
      maxBytes,
      undefined,
      undefined,
      undefined,
      MetadataContentPolicy.Retain
    );

    assert.ok(
      prepared.kind !== "dead-letter",
      "a full-cap derived array must still fit the payload budget"
    );

    const carried =
      prepared.kind === "session"
        ? prepared.session.metadata
        : prepared.firstChunk.metadata;
    const entries = (carried as Record<string, unknown>)[
      HUMAN_TURN_TIMESTAMPS_METADATA_KEY
    ];
    assert.ok(Array.isArray(entries));
    assert.equal(entries.length, MAX_METADATA_HUMAN_TURN_TIMESTAMPS);

    assert.equal(entries[0], "2026-06-10T04:30:00.000Z");
  });

  test("full-cap humanTurnTimestamps AND agentTurnTimestamps beside near-cap text do not dead-letter", () => {
    const stamp = (i: number) =>
      `2026-06-10T10:00:00.${String(i).padStart(3, "0")}+05:30`;
    const messages = [
      ...Array.from({ length: MAX_METADATA_HUMAN_TURN_TIMESTAMPS }, (_, i) => ({
        role: "human",
        timestamp: stamp(i),
        text: "w".repeat(2500),
      })),
      ...Array.from({ length: MAX_METADATA_AGENT_TURN_TIMESTAMPS }, (_, i) => ({
        role: "assistant",
        timestamp: stamp(i),
        text: "a".repeat(2500),
      })),
    ];
    const session = buildSession({
      metadata: { messages } as SyncedAgentSession["metadata"],
    });
    const maxBytes = maxSessionPayloadBytesForBatch(SESSION_PAYLOAD_BYTE_CAP);

    const prepared = prepareAgentSessionPayload(
      session,
      maxBytes,
      undefined,
      undefined,
      undefined,
      MetadataContentPolicy.Retain
    );

    assert.ok(
      prepared.kind !== "dead-letter",
      "two full-cap derived arrays must still fit the payload budget"
    );
    const carried = (
      prepared.kind === "session"
        ? prepared.session.metadata
        : prepared.firstChunk.metadata
    ) as Record<string, unknown>;
    const human = carried[HUMAN_TURN_TIMESTAMPS_METADATA_KEY];
    const agent = carried[AGENT_TURN_TIMESTAMPS_METADATA_KEY];
    assert.ok(Array.isArray(human));
    assert.ok(Array.isArray(agent));
    assert.equal(human.length, MAX_METADATA_HUMAN_TURN_TIMESTAMPS);
    assert.equal(agent.length, MAX_METADATA_AGENT_TURN_TIMESTAMPS);
    assert.equal(agent[0], "2026-06-10T04:30:00.000Z");
  });
});
