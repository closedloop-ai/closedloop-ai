/**
 * @file agent-session-sync-activity-segment-chunking.test.ts
 * @description ISS-4541 — an oversized session's activity-segment tiling is
 * CHUNKED across multiple sync parts (each part a disjoint slice) so the FULL
 * tiling reaches the cloud, instead of being TRUNCATED to a single payload (the
 * silent, unrecoverable data loss this ticket fixes). These tests pin:
 *   - full fidelity: every segment ships across the parts, none dropped, when
 *     the server advertised multi-part support (`activityChunkingSupported`);
 *   - splitting on segment BOUNDARIES (each part is a valid non-overlapping
 *     sub-tiling — the receiver keys idempotency on `startMs`);
 *   - the base payload is stripped of the tiling once paginated (no whole-tiling
 *     replication into every chunk);
 *   - version skew: when multi-part is NOT supported the tiling rides the base
 *     whole (old behavior) — which either fits or yields no chunk at all, never
 *     a silent partial. ISS-9865 added a second way to reach that empty return
 *     under the capability (a tiling row no part can carry); in both
 *     cases the caller DEGRADES to a tiling-stripped, owed delivery rather than
 *     dead-lettering the session;
 *   - mutation guard: reverting to truncate-and-drop (shipping only a prefix)
 *     fails the full-fidelity assertion.
 */
import assert from "node:assert/strict";
import {
  MAX_SYNCED_ACTIVITY_SEGMENTS,
  type SyncedActivitySegmentRow,
} from "@repo/api/src/types/agent-session";
import { describe, test } from "vitest";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import {
  chunkOversizedSession,
  estimateSessionPayloadBytes,
  type PreparedAgentSessionPayload,
  prepareAgentSessionPayload,
} from "../src/main/agent-sync/agent-session-sync-payload.js";

function buildSession(
  overrides: Partial<SyncedAgentSession> = {}
): SyncedAgentSession {
  return {
    externalSessionId: "sess-tiling",
    name: "Tiling session",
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

function buildSegments(count: number, pad = 0): SyncedActivitySegmentRow[] {
  const padValue = pad > 0 ? "x".repeat(pad) : undefined;
  return Array.from({ length: count }, (_, i) => ({
    phase: "coding",
    startMs: i * 1000,
    endMs: i * 1000 + 999,
    confidence: 0.9,
    evidenceLayers: ["structural"],
    version: 7,
    ...(padValue ? { workItemRef: padValue } : {}),
  }));
}

function buildEvents(count: number): SyncedAgentSession["events"] {
  return Array.from({ length: count }, (_, i) => ({
    externalEventId: `evt-${i}`,
    eventType: "ToolUse",
    toolName: "Read",
    createdAt: "2026-06-10T10:30:00.000Z",
  }));
}

function collectSegments(
  chunks: SyncedAgentSession[]
): SyncedActivitySegmentRow[] {
  return chunks.flatMap((chunk) => chunk.activitySegmentRows ?? []);
}

const SUPPORTED = true;

describe("ISS-4541: activity-segment tiling is chunked, never truncated", () => {
  test("paginates an oversized tiling across parts with NO row dropped (full fidelity)", () => {
    const segments = buildSegments(40, 400);
    const session = buildSession({ activitySegmentRows: segments });

    const maxBytes =
      estimateSessionPayloadBytes(buildSession({ activitySegmentRows: [] })) +
      2000;

    const chunks = chunkOversizedSession(
      session,
      maxBytes,
      undefined,
      undefined,
      SUPPORTED
    );

    assert.ok(chunks.length > 1, "expected the tiling to span multiple chunks");
    for (const chunk of chunks) {
      assert.ok(
        estimateSessionPayloadBytes(chunk) <= maxBytes,
        "every chunk stays within the byte cap"
      );
    }

    const deliveredStarts = collectSegments(chunks).map((row) => row.startMs);
    assert.deepEqual(
      deliveredStarts,
      segments.map((row) => row.startMs),
      "every segment reaches the wire exactly once, in start order"
    );
  });

  test("splits ONLY on segment boundaries — each part is a valid disjoint sub-tiling", () => {
    const segments = buildSegments(40, 400);
    const session = buildSession({ activitySegmentRows: segments });
    const maxBytes =
      estimateSessionPayloadBytes(buildSession({ activitySegmentRows: [] })) +
      2000;

    const chunks = chunkOversizedSession(
      session,
      maxBytes,
      undefined,
      undefined,
      SUPPORTED
    );

    const seenStarts = new Set<number>();
    for (const chunk of chunks) {
      const slice = chunk.activitySegmentRows ?? [];
      let prevEnd = Number.NEGATIVE_INFINITY;
      for (const row of slice) {
        assert.ok(
          !seenStarts.has(row.startMs),
          `startMs ${row.startMs} must not appear in two parts`
        );
        seenStarts.add(row.startMs);
        assert.ok(
          row.startMs >= prevEnd,
          "each part's rows stay non-overlapping"
        );
        prevEnd = row.endMs;
      }
    }
  });

  test("strips the tiling from the base — no whole-tiling replicated into every chunk", () => {
    const segments = buildSegments(40, 400);
    const session = buildSession({ activitySegmentRows: segments });
    const maxBytes =
      estimateSessionPayloadBytes(buildSession({ activitySegmentRows: [] })) +
      2000;

    const chunks = chunkOversizedSession(
      session,
      maxBytes,
      undefined,
      undefined,
      SUPPORTED
    );

    const totalDelivered = collectSegments(chunks).length;
    assert.equal(
      totalDelivered,
      segments.length,
      "the tiling is delivered once (paginated), not replicated per chunk"
    );
  });

  test("ISS-10259: every non-tiling chunk carries an EXPLICIT empty tiling, never an absent key", () => {
    const segments = buildSegments(40, 400);
    const session = buildSession({
      activitySegmentRows: segments,
      events: buildEvents(30),
    });
    const maxBytes =
      estimateSessionPayloadBytes(
        buildSession({ activitySegmentRows: [], events: [] })
      ) + 2000;

    const chunks = chunkOversizedSession(
      session,
      maxBytes,
      undefined,
      undefined,
      SUPPORTED
    );

    assert.ok(chunks.length > 1, "the fixture must actually paginate");
    for (const [index, chunk] of chunks.entries()) {
      assert.ok(
        Object.hasOwn(chunk, "activitySegmentRows"),
        `chunk ${index} omits activitySegmentRows; an absent key means "leave the stored tiling alone" to the receiver`
      );
      assert.ok(
        Array.isArray(chunk.activitySegmentRows),
        `chunk ${index} must carry an array, empty or a slice`
      );
    }

    assert.ok(
      chunks.some((chunk) => (chunk.activitySegmentRows ?? []).length === 0),
      "no chunk carried the explicit empty tiling that clears the prior revision"
    );
  });

  test("mutation guard: shipping only a prefix (truncate-and-drop) fails full fidelity", () => {
    const segments = buildSegments(40, 400);
    const session = buildSession({ activitySegmentRows: segments });
    const maxBytes =
      estimateSessionPayloadBytes(buildSession({ activitySegmentRows: [] })) +
      2000;

    const chunks = chunkOversizedSession(
      session,
      maxBytes,
      undefined,
      undefined,
      SUPPORTED
    );
    const delivered = collectSegments(chunks);

    assert.equal(
      delivered.length,
      segments.length,
      "a truncate-to-one-payload regression would drop the tail; it must not"
    );
  });

  test("version skew: without multi-part support the tiling rides the base whole (not paginated)", () => {
    const segments = buildSegments(3);
    const session = buildSession({
      activitySegmentRows: segments,
      events: buildEventSlice(30),
    });
    const maxBytes =
      estimateSessionPayloadBytes(
        buildSession({ activitySegmentRows: segments })
      ) + 300;

    const chunks = chunkOversizedSession(
      session,
      maxBytes,
      undefined,
      undefined,
      false
    );

    assert.ok(chunks.length >= 1);

    for (const chunk of chunks) {
      assert.deepEqual(
        (chunk.activitySegmentRows ?? []).map((row) => row.startMs),
        segments.map((row) => row.startMs),
        "old-cloud path keeps the full tiling in every chunk's base"
      );
    }
  });

  test("P1 #1: old-server bounded fallback — an oversized tiling degrades to a tiling-stripped session, NOT a whole-session dead-letter", () => {
    const segments = buildSegments(200, 800);
    const session = buildSession({
      activitySegmentRows: segments,
      events: buildEventSlice(5),
    });
    const maxBytes =
      estimateSessionPayloadBytes(buildSession({ activitySegmentRows: [] })) +
      2000;

    const prepared = prepareAgentSessionPayload(
      session,
      maxBytes,
      undefined,
      undefined,
      false
    );

    assert.notEqual(
      prepared.kind,
      "dead-letter",
      "the session must NOT dead-letter — the rest of it syncs, tiling deferred"
    );

    const shipped = shippedSessions(prepared);
    assert.ok(shipped.length > 0, "the session must ship");
    for (const part of shipped) {
      assert.equal(
        part.activitySegmentRows,
        undefined,
        "the oversized tiling is OMITTED (absent key), a cloud no-op — never a partial"
      );
    }
    const shippedEvents = shipped.reduce(
      (sum, part) => sum + part.events.length,
      0
    );
    assert.equal(
      shippedEvents,
      5,
      "the rest of the session (events) reaches the wire despite the deferred tiling"
    );
  });

  // ISS-14597: a session stopped at 100 parts, so a tiling this long stripped.
  test("a tiling that needs more than 100 parts ships whole on a CAPABLE server", () => {
    const segments = buildSegments(400, 800);
    const session = buildSession({ activitySegmentRows: segments });
    // ~930 B per padded row against a ~2 KB row budget: about two rows per part.
    const maxBytes =
      estimateSessionPayloadBytes(buildSession({ activitySegmentRows: [] })) +
      2000;

    const chunks = chunkOversizedSession(
      session,
      maxBytes,
      undefined,
      undefined,
      SUPPORTED
    );

    assert.ok(chunks.length > 100);
    assert.deepEqual(
      chunks.flatMap((chunk) => chunk.activitySegmentRows ?? []),
      segments
    );
  });

  test("ISS-9865: a tiling holding a row no part can carry strips on a CAPABLE server, it does not dead-letter the session", () => {
    // Dead-lettering would withhold the events, agents and metadata that sync
    // fine. The bounded fallback must cover this path as well, and stamp the
    // strip so the ISS-7265 debt is recorded and re-queued.
    const segments = buildSegments(3, 3000);
    const session = buildSession({
      activitySegmentRows: segments,
      events: buildEventSlice(5),
    });
    // ~3.1 KB per padded row against a ~2 KB row budget: no part holds one.
    const maxBytes =
      estimateSessionPayloadBytes(buildSession({ activitySegmentRows: [] })) +
      2000;

    assert.deepEqual(
      chunkOversizedSession(session, maxBytes, undefined, undefined, SUPPORTED),
      [],
      "precondition: no part can carry the tiling"
    );

    const prepared = prepareAgentSessionPayload(
      session,
      maxBytes,
      undefined,
      undefined,
      SUPPORTED
    );

    assert.notEqual(
      prepared.kind,
      "dead-letter",
      "the session must NOT dead-letter — the rest of it syncs, tiling deferred"
    );
    const shipped = shippedSessions(prepared);
    assert.ok(shipped.length > 0, "the session must ship");
    for (const part of shipped) {
      assert.equal(
        part.activitySegmentRows,
        undefined,
        "the tiling is OMITTED (absent key), a cloud no-op — never a partial"
      );
      assert.equal(
        part.activitySegmentRowsStripped,
        true,
        "the strip is stamped, so the confirmed delivery records the tiling debt"
      );
    }
    assert.equal(
      shipped.reduce((sum, part) => sum + part.events.length, 0),
      5,
      "the rest of the session reaches the wire despite the deferred tiling"
    );
  });

  test("version skew: the low-level chunker refuses to truncate an oversized UNSUPPORTED tiling (returns [])", () => {
    const segments = buildSegments(200, 800);
    const session = buildSession({ activitySegmentRows: segments });
    const maxBytes =
      estimateSessionPayloadBytes(buildSession({ activitySegmentRows: [] })) +
      2000;

    const chunks = chunkOversizedSession(
      session,
      maxBytes,
      undefined,
      undefined,
      false
    );
    assert.deepEqual(
      chunks,
      [],
      "an oversized tiling with no multi-part support is never truncated by the chunker"
    );
  });

  test("P1 #2: no activity chunk exceeds MAX_SYNCED_ACTIVITY_SEGMENTS rows even when the byte cap would fit more", () => {
    const rowCount = MAX_SYNCED_ACTIVITY_SEGMENTS + 250;
    const segments = buildSegments(rowCount);
    const session = buildSession({ activitySegmentRows: segments });

    const maxBytes =
      estimateSessionPayloadBytes(buildSession({ activitySegmentRows: [] })) +
      50_000_000;

    const chunks = chunkOversizedSession(
      session,
      maxBytes,
      undefined,
      undefined,
      SUPPORTED
    );

    assert.ok(
      chunks.length >= 2,
      "the row cap must force the oversized tiling across >1 chunk"
    );
    for (const chunk of chunks) {
      assert.ok(
        (chunk.activitySegmentRows ?? []).length <=
          MAX_SYNCED_ACTIVITY_SEGMENTS,
        "no chunk may exceed the receiver's per-payload row cap"
      );
    }

    assert.equal(
      collectSegments(chunks).length,
      rowCount,
      "every segment still reaches the wire exactly once"
    );
  });

  test("stamps every activity-segment chunk with a contiguous {index,total} marker", () => {
    const segments = buildSegments(40, 400);
    const session = buildSession({ activitySegmentRows: segments });
    const maxBytes =
      estimateSessionPayloadBytes(buildSession({ activitySegmentRows: [] })) +
      2000;

    const chunks = chunkOversizedSession(
      session,
      maxBytes,
      undefined,
      undefined,
      SUPPORTED
    );

    const total = chunks.length;
    chunks.forEach((chunk, index) => {
      assert.equal(chunk.chunk?.index, index, "0-based contiguous index");
      assert.equal(chunk.chunk?.total, total, "each chunk carries the total");
    });
  });
});

function shippedSessions(
  prepared: PreparedAgentSessionPayload
): SyncedAgentSession[] {
  if (prepared.kind === "session") {
    return [prepared.session];
  }
  if (prepared.kind === "chunked") {
    return [prepared.firstChunk, ...prepared.remainingChunks];
  }
  return [];
}

function buildEventSlice(count: number): SyncedAgentSession["events"] {
  return Array.from({ length: count }, (_, i) => ({
    externalEventId: `evt-${i}`,
    eventType: "ToolUse",
    toolName: "Read",
    createdAt: "2026-06-10T10:30:00.000Z",
  }));
}
