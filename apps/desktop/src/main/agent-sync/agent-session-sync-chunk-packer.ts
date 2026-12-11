import { SYNC_DECOMPRESSED_CHUNK_TARGET_BYTES } from "@repo/api/src/types/agent-session-sync-limits";
import {
  identitySyncPayloadSizer,
  type SyncPayloadSizer,
} from "./agent-session-sync-compression.js";
import type {
  SyncedAgentSession,
  SyncedAgentSessionChunkMeta,
} from "./agent-session-sync-contract.js";

export const CHUNK_MARKER_SIZE_RESERVE: SyncedAgentSessionChunkMeta = {
  index: Number.MAX_SAFE_INTEGER - 1,
  total: Number.MAX_SAFE_INTEGER,
};

export const EXPANDED_EVIDENCE_CHUNK_MARKER_SIZE_RESERVE: SyncedAgentSessionChunkMeta =
  {
    index: Number.MAX_SAFE_INTEGER - 1,
    total: Number.MAX_SAFE_INTEGER,
    operationEvidencePages: true,
  };

/**
 * Greedily pack `items` into byte-bounded chunks (each built via `buildChunk`),
 * appending finished chunks to `chunks`. Returns false — signaling the caller
 * to dead-letter — when a single item plus the replicated metadata exceeds
 * `maxBytes`.
 *
 * FEA-3719: measure the replicated per-chunk base (metadata + agents + the
 * empty paginated stream) ONCE and track each in-progress chunk's serialized
 * size with a running byte total, instead of re-`JSON.stringify`-ing the whole
 * session for every candidate item. Because `JSON.stringify` emits no
 * whitespace, a chunk's exact serialized byte length is the empty-stream base
 * plus each item's own JSON byte length plus one separator (`,`) byte between
 * items — i.e. `[a,b]` is `[` + a + `,` + b + `]`, and the empty `[]` base
 * already accounts for the two bracket bytes. This keeps chunking O(N·itemSize)
 * rather than O(N·(metadata + slice)), which matters now that FEA-3672 pushed
 * `metadata.messages[]` previews to ~60–76 KiB replicated into every chunk.
 *
 * FEA-4138: the O(1) running-byte-total is only valid when the sizer measures
 * RAW JSON, whose length is exactly additive across items + one separator byte.
 * Compressed (gzip) byte length is NOT additive — adding an item can grow the
 * compressed size by more or less than its raw contribution — so when the cap
 * bounds compressed bytes the greedy pack must re-measure each candidate chunk's
 * true compressed size. That path is O(N·chunkCompress) but only runs on the
 * rare session that STILL exceeds the cap after whole-session compression.
 */
export function appendPaginatedChunks<T>(
  chunks: SyncedAgentSession[],
  items: readonly T[],
  maxBytes: number,
  buildChunk: (slice: T[]) => SyncedAgentSession,
  sizer: SyncPayloadSizer = identitySyncPayloadSizer,
  maxDecompressedBytes: number = SYNC_DECOMPRESSED_CHUNK_TARGET_BYTES,

  maxRowsPerChunk: number = Number.POSITIVE_INFINITY,

  itemRowCount: (item: T) => number = singleRowPerItem
): boolean {
  if (sizer.encoding !== identitySyncPayloadSizer.encoding) {
    return appendPaginatedChunksByMeasuredSize(
      chunks,
      items,
      maxBytes,
      buildChunk,
      sizer,
      maxDecompressedBytes,
      maxRowsPerChunk,
      itemRowCount
    );
  }

  const baseBytes = sizer.byteLength(buildChunk([]));

  let current: T[] = [];
  let currentBytes = baseBytes;
  let currentRows = 0;
  for (const item of items) {
    const itemBytes = Buffer.byteLength(JSON.stringify(item));
    const itemRows = itemRowCount(item);

    const marginalBytes = current.length > 0 ? itemBytes + 1 : itemBytes;

    if (
      currentBytes + marginalBytes <= maxBytes &&
      currentRows + itemRows <= maxRowsPerChunk
    ) {
      current.push(item);
      currentBytes += marginalBytes;
      currentRows += itemRows;
      continue;
    }
    if (current.length === 0) {
      return false;
    }
    chunks.push(buildChunk(current));
    current = [item];
    currentBytes = baseBytes + itemBytes;
    currentRows = itemRows;
    if (currentBytes > maxBytes || currentRows > maxRowsPerChunk) {
      return false;
    }
  }
  if (current.length > 0) {
    chunks.push(buildChunk(current));
  }
  return true;
}

/**
 * Pack the three REQUIRED streams into `chunks`, in priority order, and report
 * whether all of them fit. False means the caller must dead-letter: a required
 * stream that cannot be carried in full is never shipped in part.
 *
 * ISS-4541: the activity tiling must reach the cloud IN FULL or the whole
 * session dead-letters for a larger retry (a partial tiling is silent data
 * loss).
 *
 * P1 #2 — each activity chunk is bounded at `maxActivityRowsPerChunk` rows, not
 * bytes alone. The cloud wire schema caps `activitySegmentRows` per payload, so
 * a byte-fitting slice with MORE rows would be rejected by the receiver and
 * re-prepared identically FOREVER.
 *
 * ISS-9859: the two PR lists, `prRefs` then `prs`, join the same tier for the
 * same reason — a session that cannot carry them all dead-letters rather than
 * shipping a partial set. Each list packs as its own run of parts rather than
 * sharing one: a part then varies a single array, so its measured empty chunk
 * already holds that array's key and the additive byte count stays exact. A
 * stream the caller is not paginating arrives empty, which packs nothing and
 * succeeds.
 */
export function appendRequiredStreamChunks<EventRow, SegmentRow, PrRef, Pr>(
  chunks: SyncedAgentSession[],
  streams: {
    events: readonly EventRow[];
    buildEventChunk: (slice: EventRow[]) => SyncedAgentSession;
    activitySegmentRows: readonly SegmentRow[];
    buildActivitySegmentChunk: (slice: SegmentRow[]) => SyncedAgentSession;
    maxActivityRowsPerChunk: number;
    prRefs: readonly PrRef[];
    buildPrRefChunk: (slice: PrRef[]) => SyncedAgentSession;
    prs: readonly Pr[];
    buildPrChunk: (slice: Pr[]) => SyncedAgentSession;
    maxBytes: number;
    sizer: SyncPayloadSizer;
    maxDecompressedBytes: number;
  }
): boolean {
  return (
    appendPaginatedChunks(
      chunks,
      streams.events,
      streams.maxBytes,
      streams.buildEventChunk,
      streams.sizer,
      streams.maxDecompressedBytes
    ) &&
    appendPaginatedChunks(
      chunks,
      streams.activitySegmentRows,
      streams.maxBytes,
      streams.buildActivitySegmentChunk,
      streams.sizer,
      streams.maxDecompressedBytes,
      streams.maxActivityRowsPerChunk
    ) &&
    appendPaginatedChunks(
      chunks,
      streams.prRefs,
      streams.maxBytes,
      streams.buildPrRefChunk,
      streams.sizer,
      streams.maxDecompressedBytes
    ) &&
    appendPaginatedChunks(
      chunks,
      streams.prs,
      streams.maxBytes,
      streams.buildPrChunk,
      streams.sizer,
      streams.maxDecompressedBytes
    )
  );
}

export function withinDecompressedCeiling(
  value: SyncedAgentSession,
  sizer: SyncPayloadSizer,
  maxDecompressedBytes: number
): boolean {
  if (sizer.encoding === identitySyncPayloadSizer.encoding) {
    return true;
  }
  return sizer.decompressedByteLength(value) <= maxDecompressedBytes;
}

export function remainingChunkByteBudget(
  emptyChunk: SyncedAgentSession,
  maxBytes: number,
  sizer: SyncPayloadSizer,
  maxDecompressedBytes: number
): number {
  if (sizer.encoding === identitySyncPayloadSizer.encoding) {
    return maxBytes - sizer.byteLength(emptyChunk);
  }
  return maxDecompressedBytes - sizer.decompressedByteLength(emptyChunk);
}

function appendPaginatedChunksByMeasuredSize<T>(
  chunks: SyncedAgentSession[],
  items: readonly T[],
  maxBytes: number,
  buildChunk: (slice: T[]) => SyncedAgentSession,
  sizer: SyncPayloadSizer,
  maxDecompressedBytes: number = SYNC_DECOMPRESSED_CHUNK_TARGET_BYTES,

  maxRowsPerChunk: number = Number.POSITIVE_INFINITY,

  itemRowCount: (item: T) => number = singleRowPerItem
): boolean {
  const baseBytes = sizer.decompressedByteLength(buildChunk([]));

  const sealChunk = (slice: T[]): boolean =>
    gzipVerifyOrSplit(chunks, slice, maxBytes, buildChunk, sizer);

  let current: T[] = [];
  let currentBytes = baseBytes;
  let currentRows = 0;
  for (const item of items) {
    const itemBytes = Buffer.byteLength(JSON.stringify(item));
    const itemRows = itemRowCount(item);
    const marginalBytes = current.length > 0 ? itemBytes + 1 : itemBytes;

    if (
      currentBytes + marginalBytes <= maxDecompressedBytes &&
      currentRows + itemRows <= maxRowsPerChunk
    ) {
      current.push(item);
      currentBytes += marginalBytes;
      currentRows += itemRows;
      continue;
    }
    if (current.length === 0) {
      return false;
    }
    if (!sealChunk(current)) {
      return false;
    }
    current = [item];
    currentBytes = baseBytes + itemBytes;
    currentRows = itemRows;
    if (currentBytes > maxDecompressedBytes || currentRows > maxRowsPerChunk) {
      return false;
    }
  }
  if (current.length > 0) {
    return sealChunk(current);
  }
  return true;
}

/**
 * FEA-4152: seal one raw-budget-bounded slice into `chunks`, verifying its gzip
 * size against the compressed wire cap exactly ONCE. When the sealed slice still
 * exceeds `maxBytes` compressed (incompressible items), bisect it with a bounded
 * probe — split in half and recurse — so a rare over-cap chunk costs
 * O(log itemCount) gzip checks, never O(itemCount). Returns false (dead-letter)
 * if a single item's own chunk exceeds the wire cap.
 */
function gzipVerifyOrSplit<T>(
  chunks: SyncedAgentSession[],
  slice: T[],
  maxBytes: number,
  buildChunk: (chunkSlice: T[]) => SyncedAgentSession,
  sizer: SyncPayloadSizer
): boolean {
  const built = buildChunk(slice);
  if (sizer.byteLength(built) <= maxBytes) {
    chunks.push(built);
    return true;
  }

  if (slice.length <= 1) {
    return false;
  }
  const mid = Math.ceil(slice.length / 2);
  return (
    gzipVerifyOrSplit(
      chunks,
      slice.slice(0, mid),
      maxBytes,
      buildChunk,
      sizer
    ) &&
    gzipVerifyOrSplit(chunks, slice.slice(mid), maxBytes, buildChunk, sizer)
  );
}

function singleRowPerItem(): number {
  return 1;
}
