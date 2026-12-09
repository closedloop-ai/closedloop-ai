import { SyncPayloadEncoding } from "@repo/api/src/types/agent-session";
import { describe, expect, it } from "vitest";
import {
  appendPaginatedChunks,
  appendRequiredStreamChunks,
  remainingChunkByteBudget,
  withinDecompressedCeiling,
} from "../src/main/agent-sync/agent-session-sync-chunk-packer.js";
import {
  identitySyncPayloadSizer,
  rawJsonByteLength,
  type SyncPayloadSizer,
} from "../src/main/agent-sync/agent-session-sync-compression.js";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { makeSyncedSession } from "./fake-sync-source.js";

type EventRow = SyncedAgentSession["events"][number];

const BASE = makeSyncedSession("packer", "2026-06-08T12:00:00.000Z");

function eventRow(id: string, padding = 0): EventRow {
  return {
    externalEventId: `${id}${"x".repeat(padding)}`,
    eventType: "ToolUse",
    createdAt: "2026-06-08T12:00:00.000Z",
  };
}

function buildEventChunk(slice: EventRow[]): SyncedAgentSession {
  return { ...BASE, events: slice };
}

function bytesOf(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value));
}

function filler(count: number): SyncedAgentSession[] {
  return Array.from({ length: count }, () => buildEventChunk([]));
}

function idsOf(chunks: SyncedAgentSession[]): string[][] {
  return chunks.map((chunk) => chunk.events.map((e) => e.externalEventId));
}

function perEventGzipSizer(bytesPerEvent: number): SyncPayloadSizer {
  return {
    encoding: SyncPayloadEncoding.Gzip,
    byteLength: (value) =>
      isSession(value) ? value.events.length * bytesPerEvent : 0,
    decompressedByteLength: rawJsonByteLength,
  };
}

function isSession(value: unknown): value is SyncedAgentSession {
  return typeof value === "object" && value !== null && "events" in value;
}

const BASE_BYTES = bytesOf(buildEventChunk([]));

describe("appendPaginatedChunks identity path limits", () => {
  it("dead-letters when the item that opens a fresh chunk cannot fit alone", () => {
    const small = eventRow("a");
    const huge = eventRow("b", 400);
    const maxBytes = BASE_BYTES + bytesOf(small) + 10;
    const chunks: SyncedAgentSession[] = [];

    const ok = appendPaginatedChunks(
      chunks,
      [small, huge],
      maxBytes,
      buildEventChunk
    );

    expect(ok).toBe(false);
    expect(idsOf(chunks)).toEqual([["a"]]);
  });

  it("dead-letters when the item that opens a fresh chunk exceeds the row ceiling", () => {
    const rows = new Map<string, number>([
      ["a", 1],
      ["b", 3],
    ]);
    const chunks: SyncedAgentSession[] = [];

    const ok = appendPaginatedChunks(
      chunks,
      [eventRow("a"), eventRow("b")],
      1_000_000,
      buildEventChunk,
      identitySyncPayloadSizer,
      4_000_000,
      2,
      (item) => rows.get(item.externalEventId) ?? 0
    );

    expect(ok).toBe(false);
    expect(idsOf(chunks)).toEqual([["a"]]);
  });

  // ISS-14597: a session stopped at 100 parts.
  it("keeps sealing chunks past 100 parts", () => {
    const chunks = filler(100);
    const a = eventRow("a");

    const ok = appendPaginatedChunks(
      chunks,
      [a, eventRow("b")],
      BASE_BYTES + bytesOf(a) + 1,
      buildEventChunk
    );

    expect(ok).toBe(true);
    expect(idsOf(chunks.slice(100))).toEqual([["a"], ["b"]]);
  });

  it("packs nothing and succeeds for an empty stream", () => {
    const chunks: SyncedAgentSession[] = [];

    expect(appendPaginatedChunks(chunks, [], 10, buildEventChunk)).toBe(true);
    expect(chunks).toEqual([]);
  });
});

describe("appendPaginatedChunks gzip path", () => {
  it("bisects a sealed chunk that exceeds the compressed wire cap", () => {
    const chunks: SyncedAgentSession[] = [];

    const ok = appendPaginatedChunks(
      chunks,
      ["a", "b", "c", "d"].map((id) => eventRow(id)),
      250,
      buildEventChunk,
      perEventGzipSizer(100)
    );

    expect(ok).toBe(true);
    expect(idsOf(chunks)).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("keeps a sealed chunk whole when it clears the compressed cap", () => {
    const chunks: SyncedAgentSession[] = [];

    const ok = appendPaginatedChunks(
      chunks,
      ["a", "b", "c"].map((id) => eventRow(id)),
      300,
      buildEventChunk,
      perEventGzipSizer(100)
    );

    expect(ok).toBe(true);
    expect(idsOf(chunks)).toEqual([["a", "b", "c"]]);
  });

  it("keeps sealing chunks past 100 parts", () => {
    const chunks = filler(100);
    const a = eventRow("a");

    const ok = appendPaginatedChunks(
      chunks,
      [a, eventRow("b")],
      1_000_000,
      buildEventChunk,
      perEventGzipSizer(1),
      BASE_BYTES + bytesOf(a) + 1
    );

    expect(ok).toBe(true);
    expect(idsOf(chunks.slice(100))).toEqual([["a"], ["b"]]);
  });

  it("dead-letters a single item whose own chunk exceeds the compressed cap", () => {
    const chunks: SyncedAgentSession[] = [];

    const ok = appendPaginatedChunks(
      chunks,
      [eventRow("a")],
      50,
      buildEventChunk,
      perEventGzipSizer(100)
    );

    expect(ok).toBe(false);
    expect(chunks).toEqual([]);
  });

  it("seals by the decompressed ceiling and dead-letters an item over it alone", () => {
    const small = eventRow("a");
    const huge = eventRow("b", 400);
    const ceiling = BASE_BYTES + bytesOf(small) + 10;
    const chunks: SyncedAgentSession[] = [];

    const ok = appendPaginatedChunks(
      chunks,
      [small, huge],
      1_000_000,
      buildEventChunk,
      perEventGzipSizer(1),
      ceiling
    );

    expect(ok).toBe(false);
    expect(idsOf(chunks)).toEqual([["a"]]);
  });

  it("dead-letters a first item that alone overflows the decompressed ceiling", () => {
    const chunks: SyncedAgentSession[] = [];

    const ok = appendPaginatedChunks(
      chunks,
      [eventRow("a", 400)],
      1_000_000,
      buildEventChunk,
      perEventGzipSizer(1),
      BASE_BYTES + 10
    );

    expect(ok).toBe(false);
    expect(chunks).toEqual([]);
  });

  it("seals at the row ceiling, and fails when one item's rows exceed it", () => {
    const rows = new Map<string, number>([
      ["a", 1],
      ["b", 1],
      ["c", 5],
    ]);
    const chunks: SyncedAgentSession[] = [];

    const ok = appendPaginatedChunks(
      chunks,
      ["a", "b", "c"].map((id) => eventRow(id)),
      1_000_000,
      buildEventChunk,
      perEventGzipSizer(1),
      4_000_000,
      1,
      (item) => rows.get(item.externalEventId) ?? 0
    );

    expect(ok).toBe(false);
    expect(idsOf(chunks)).toEqual([["a"], ["b"]]);
  });

  it("returns true without sealing for an empty stream", () => {
    const chunks: SyncedAgentSession[] = [];

    expect(
      appendPaginatedChunks(
        chunks,
        [],
        10,
        buildEventChunk,
        perEventGzipSizer(1)
      )
    ).toBe(true);
    expect(chunks).toEqual([]);
  });
});

describe("appendRequiredStreamChunks", () => {
  it("stops at the first required stream that cannot be carried", () => {
    const chunks: SyncedAgentSession[] = [];
    const prChunks: string[] = [];

    const ok = appendRequiredStreamChunks(chunks, {
      events: [eventRow("e1")],
      buildEventChunk,
      activitySegmentRows: [eventRow("s1"), eventRow("s2")],
      buildActivitySegmentChunk: buildEventChunk,
      maxActivityRowsPerChunk: 0,
      prRefs: [eventRow("r1")],
      buildPrRefChunk: (slice) => {
        prChunks.push("ref");
        return buildEventChunk(slice);
      },
      prs: [],
      buildPrChunk: buildEventChunk,
      maxBytes: 1_000_000,
      sizer: identitySyncPayloadSizer,
      maxDecompressedBytes: 4_000_000,
    });

    expect(ok).toBe(false);
    expect(idsOf(chunks)).toEqual([["e1"]]);
    expect(prChunks).toEqual([]);
  });

  it("packs every required stream in order when all fit", () => {
    const chunks: SyncedAgentSession[] = [];

    const ok = appendRequiredStreamChunks(chunks, {
      events: [eventRow("e1")],
      buildEventChunk,
      activitySegmentRows: [eventRow("s1"), eventRow("s2")],
      buildActivitySegmentChunk: buildEventChunk,
      maxActivityRowsPerChunk: 1,
      prRefs: [eventRow("r1")],
      buildPrRefChunk: buildEventChunk,
      prs: [eventRow("p1")],
      buildPrChunk: buildEventChunk,
      maxBytes: 1_000_000,
      sizer: identitySyncPayloadSizer,
      maxDecompressedBytes: 4_000_000,
    });

    expect(ok).toBe(true);
    expect(idsOf(chunks)).toEqual([["e1"], ["s1"], ["s2"], ["r1"], ["p1"]]);
  });
});

describe("decompressed ceiling helpers", () => {
  const chunk = buildEventChunk([eventRow("a")]);
  const chunkBytes = bytesOf(chunk);

  it("never binds the ceiling on the identity path", () => {
    expect(withinDecompressedCeiling(chunk, identitySyncPayloadSizer, 1)).toBe(
      true
    );
  });

  it("measures decompressed bytes against the ceiling on the gzip path", () => {
    const sizer = perEventGzipSizer(1);

    expect(withinDecompressedCeiling(chunk, sizer, chunkBytes)).toBe(true);
    expect(withinDecompressedCeiling(chunk, sizer, chunkBytes - 1)).toBe(false);
  });

  it("budgets identity chunks against the wire cap", () => {
    expect(
      remainingChunkByteBudget(chunk, 10_000, identitySyncPayloadSizer, 1)
    ).toBe(10_000 - chunkBytes);
  });

  it("budgets gzip chunks against the decompressed ceiling", () => {
    expect(
      remainingChunkByteBudget(chunk, 1, perEventGzipSizer(1), 50_000)
    ).toBe(50_000 - chunkBytes);
  });
});
