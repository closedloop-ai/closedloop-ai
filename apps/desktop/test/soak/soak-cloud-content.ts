/**
 * @file soak-cloud-content.ts
 * @description ISS-6099 — the CONTENT half of the mock cloud's bookkeeping.
 *
 * Before this module the mock retained envelope metadata only
 * (`externalSessionId`, chunk index/total, dataRevision, encoding, batchId), so
 * every number the soak produced measured correctly-identified ENVELOPES
 * arriving. It could not tell a session whose events/agents/tokenEvents/
 * activity segments survived the trip from one that arrived as a husk — which
 * is exactly the shape of this repo's documented `.strict()` boundary-schema
 * trap, where a producer emits a field the boundary rejects and the whole unit
 * is silently dropped and re-dropped on every retry.
 *
 * ## What is retained, and the bound
 *
 * Retention is deliberately O(1) per session, NOT a copy of the 2.1 GB corpus:
 *
 *  - **Per delivered session:** relation counts, a content digest, byte size,
 *    delivery count. ~250 B × ~3,000 sessions ≈ 0.75 MB.
 *  - **Per in-flight chunk sequence:** one 64-char digest per chunk index plus
 *    accumulated counts — chunk BODIES are never held on this path. Released
 *    the moment the sequence assembles.
 *  - **Read-back sample:** full assembled bodies for the first
 *    {@link READBACK_SAMPLE_SESSIONS} sessions, hard-capped at
 *    {@link READBACK_SAMPLE_MAX_BYTES} in total.
 *
 * Ceiling ≈ 10 MiB. A harness that OOMs is not an improvement on a harness that
 * measures the wrong thing.
 *
 * ## Why fidelity is asserted against the SERIALIZED payload, not re-derived SQL
 *
 * ISS-6099 asks for "counts per relation … against the local source". A literal
 * reading — re-run the producer's queries in SQL and demand equality — would be
 * a false-alarm generator, because the payload builder applies documented caps
 * and slices on the way out (`eventRowCap`, `SESSION_TRACE_SOURCE_LIMITS`,
 * `ACTIVITY_SEGMENT_SYNC_MAX_ROWS`). A cap is not a drop, and an oracle that
 * cannot tell them apart is worse than no oracle.
 *
 * So fidelity is asserted two ways, both of which a cap can never trip:
 *
 *  1. **Transport fidelity** (this module): the delivered content must be
 *     internally coherent — required schema fields present, chunk sequences
 *     contiguous and total-consistent, and the same (session, dataRevision)
 *     delivered twice must hash identically. A retry that silently drops a
 *     field diverges here.
 *  2. **Cap-safe local cross-check** (`soak-cycle-record.ts`): a session the
 *     local DB says HAS events must not arrive carrying zero of them. One-
 *     directional and therefore cap-proof: no cap turns a non-empty relation
 *     into an empty one.
 */

import { createHash } from "node:crypto";

const PARTITIONED_RELATION_FIELDS = [
  "events",
  "tokenEvents",
  "activitySegmentRows",
] as const;

const REPLICATED_RELATION_FIELDS = [
  "agents",
  "tokenUsageByModel",
  "activityBuckets",
  "prs",
] as const;

const RELATION_FIELDS = [
  ...PARTITIONED_RELATION_FIELDS,
  ...REPLICATED_RELATION_FIELDS,
] as const;

const REQUIRED_SESSION_FIELDS = [
  "externalSessionId",
  "status",
  "startedAt",
  "updatedAt",
] as const;

const REQUIRED_RELATION_FIELDS = [
  "agents",
  "events",
  "tokenUsageByModel",
] as const;

export const READBACK_SAMPLE_SESSIONS = 25;

export const READBACK_SAMPLE_MAX_BYTES = 8 * 1024 * 1024;

export const MAX_TRACKED_CHUNK_SEQUENCES = 2048;

export const READBACK_MAX_VIOLATIONS = 200;

export type RelationCounts = Record<(typeof RELATION_FIELDS)[number], number>;

export type DeliveredSessionContent = {
  externalSessionId: string;
  dataRevision: number | null;
  chunkTotal: number | null;
  relations: RelationCounts;
  metadataKeys: number;

  contentDigest: string;
  payloadBytes: number;
  deliveries: number;
};

export type ContentViolation = {
  externalSessionId: string;
  kind: ContentViolationKind;
  detail: string;
};

export const ContentViolationKind = {
  MissingRequiredField: "missing_required_field",

  MissingRequiredRelation: "missing_required_relation",
  ChunkIndexOutOfRange: "chunk_index_out_of_range",

  ChunkDuplicateIndex: "chunk_duplicate_index",
  ChunkTotalConflict: "chunk_total_conflict",

  ChunkTotalInvalid: "chunk_total_invalid",

  DataRevisionInvalid: "data_revision_invalid",

  ReplicatedRelationDivergence: "replicated_relation_divergence",
  DigestDivergence: "digest_divergence",
  ChunkTrackingOverflow: "chunk_tracking_overflow",

  SchemaVersionMismatch: "schema_version_mismatch",

  SessionCountMismatch: "session_count_mismatch",

  MissingFromReadBack: "missing_from_read_back",
} as const;
export type ContentViolationKind =
  (typeof ContentViolationKind)[keyof typeof ContentViolationKind];

export type ReadBackEntry = {
  externalSessionId: string;
  contentDigest: string;
  relations: RelationCounts;
  metadataKeys: number;
  payloadBytes: number;
  deliveries: number;
};

export type ReadBackResponse = {
  index: ReadBackEntry[];

  violations: ContentViolation[];

  violationCount: number;

  sample: { externalSessionId: string; session: unknown }[];
  sampleBytes: number;

  sampleTruncated: boolean;
};

type ChunkAccumulator = {
  total: number;

  chunkDigests: Map<number, string>;
  relations: RelationCounts;

  replicatedSeen: boolean;
  metadataKeys: number;
  payloadBytes: number;

  sampleParts: Map<number, unknown> | null;
};

export type ContentState = {
  delivered: Map<string, DeliveredSessionContent>;

  violations: ContentViolation[];

  violationCount: number;
  accumulators: Map<string, ChunkAccumulator>;

  declaredTotals: Map<string, number>;
  sampleBodies: Map<string, unknown>;
  sampleBytes: number;

  pendingSampleSessions: number;
  pendingSampleBytes: number;
  sampleTruncated: boolean;
};

export const BATCH_SCOPED_VIOLATION_ID = "-";

export function freshContentState(): ContentState {
  return {
    delivered: new Map(),
    violations: [],
    violationCount: 0,
    accumulators: new Map(),
    declaredTotals: new Map(),
    sampleBodies: new Map(),
    sampleBytes: 0,
    pendingSampleSessions: 0,
    pendingSampleBytes: 0,
    sampleTruncated: false,
  };
}

export function zeroRelations(): RelationCounts {
  const counts = {} as RelationCounts;
  for (const field of RELATION_FIELDS) {
    counts[field] = 0;
  }
  return counts;
}

function countRelations(session: Record<string, unknown>): RelationCounts {
  const counts = zeroRelations();
  for (const field of RELATION_FIELDS) {
    const value = session[field];
    counts[field] = Array.isArray(value) ? value.length : 0;
  }
  return counts;
}

function mergeChunkRelations(
  state: ContentState,
  id: string,
  accumulator: ChunkAccumulator,
  from: RelationCounts
): void {
  for (const field of PARTITIONED_RELATION_FIELDS) {
    accumulator.relations[field] += from[field];
  }
  if (!accumulator.replicatedSeen) {
    for (const field of REPLICATED_RELATION_FIELDS) {
      accumulator.relations[field] = from[field];
    }
    accumulator.replicatedSeen = true;
    return;
  }
  const diverged = REPLICATED_RELATION_FIELDS.filter(
    (field) => accumulator.relations[field] !== from[field]
  );
  if (diverged.length > 0) {
    recordViolation(
      state,
      id,
      ContentViolationKind.ReplicatedRelationDivergence,
      diverged
        .map(
          (field) =>
            `${field} ${accumulator.relations[field]} then ${from[field]}`
        )
        .join(",")
    );
  }
}

function countMetadataKeys(session: Record<string, unknown>): number {
  const metadata = session.metadata;
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return 0;
  }
  return Object.keys(metadata).length;
}

function digestOf(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function missingRequiredFields(session: Record<string, unknown>): string[] {
  return REQUIRED_SESSION_FIELDS.filter((field) => {
    const value = session[field];
    return typeof value !== "string" || value.length === 0;
  });
}

function missingRequiredRelations(session: Record<string, unknown>): string[] {
  return REQUIRED_RELATION_FIELDS.filter(
    (field) => !Array.isArray(session[field])
  );
}

function recordViolation(
  state: ContentState,
  externalSessionId: string,
  kind: ContentViolationKind,
  detail: string
): void {
  state.violationCount += 1;
  if (state.violations.length >= READBACK_MAX_VIOLATIONS) {
    return;
  }
  state.violations.push({ externalSessionId, kind, detail });
}

function commitDelivery(
  state: ContentState,
  entry: Omit<DeliveredSessionContent, "deliveries">
): void {
  const existing = state.delivered.get(entry.externalSessionId);
  if (!existing) {
    state.delivered.set(entry.externalSessionId, { ...entry, deliveries: 1 });
    return;
  }
  if (
    existing.dataRevision === entry.dataRevision &&
    existing.contentDigest !== entry.contentDigest
  ) {
    recordViolation(
      state,
      entry.externalSessionId,
      ContentViolationKind.DigestDivergence,
      `dataRevision ${String(entry.dataRevision)}: ${existing.contentDigest.slice(0, 12)} then ${entry.contentDigest.slice(0, 12)}`
    );
  }
  existing.deliveries += 1;
  existing.dataRevision = entry.dataRevision;
  existing.contentDigest = entry.contentDigest;
  existing.relations = entry.relations;
  existing.metadataKeys = entry.metadataKeys;
  existing.payloadBytes = entry.payloadBytes;
  existing.chunkTotal = entry.chunkTotal;
}

function isSampleEligible(state: ContentState, id: string): boolean {
  if (state.sampleBodies.has(id)) {
    return true;
  }
  return (
    state.sampleBodies.size + state.pendingSampleSessions <
      READBACK_SAMPLE_SESSIONS &&
    state.sampleBytes + state.pendingSampleBytes < READBACK_SAMPLE_MAX_BYTES
  );
}

function releaseSampleReservation(
  state: ContentState,
  accumulator: ChunkAccumulator,
  markTruncated: boolean
): void {
  if (!accumulator.sampleParts) {
    return;
  }
  accumulator.sampleParts = null;
  state.pendingSampleSessions = Math.max(0, state.pendingSampleSessions - 1);
  state.pendingSampleBytes = Math.max(
    0,
    state.pendingSampleBytes - accumulator.payloadBytes
  );
  if (markTruncated) {
    state.sampleTruncated = true;
  }
}

function retainSampleBody(
  state: ContentState,
  id: string,
  body: unknown,
  bytes: number
): void {
  if (state.sampleBodies.has(id)) {
    return;
  }
  if (
    state.sampleBodies.size >= READBACK_SAMPLE_SESSIONS ||
    state.sampleBytes + bytes > READBACK_SAMPLE_MAX_BYTES
  ) {
    state.sampleTruncated = true;
    return;
  }
  state.sampleBodies.set(id, body);
  state.sampleBytes += bytes;
}

function recordWholeSession(
  state: ContentState,
  id: string,
  session: Record<string, unknown>,
  dataRevision: number | null
): void {
  const serialized = JSON.stringify(session);
  const relations = countRelations(session);
  const metadataKeys = countMetadataKeys(session);
  const payloadBytes = Buffer.byteLength(serialized, "utf8");

  retainSampleBody(state, id, session, payloadBytes);
  commitDelivery(state, {
    externalSessionId: id,
    dataRevision,
    chunkTotal: null,
    relations,
    metadataKeys,
    contentDigest: digestOf(serialized),
    payloadBytes,
  });
}

function recordChunkRepeat(
  state: ContentState,
  id: string,
  chunk: { index: number; total: number },
  priorDigest: string,
  digest: string
): void {
  if (priorDigest === digest) {
    return;
  }
  recordViolation(
    state,
    id,
    ContentViolationKind.ChunkDuplicateIndex,
    `index ${chunk.index} of total ${chunk.total} re-sent with different content: ${priorDigest.slice(0, 12)} then ${digest.slice(0, 12)}`
  );
}

function recordChunk(
  state: ContentState,
  id: string,
  session: Record<string, unknown>,
  dataRevision: number | null,
  chunk: { index: number; total: number }
): boolean {
  if (!Number.isInteger(chunk.total) || chunk.total <= 0) {
    recordViolation(
      state,
      id,
      ContentViolationKind.ChunkTotalInvalid,
      `total ${String(chunk.total)} is not a usable part count`
    );
    return false;
  }
  const revisionKey = `${id}#${String(dataRevision)}`;
  const declaredTotal = state.declaredTotals.get(revisionKey);
  if (declaredTotal !== undefined && declaredTotal !== chunk.total) {
    recordViolation(
      state,
      id,
      ContentViolationKind.ChunkTotalConflict,
      `total ${declaredTotal} then ${chunk.total} at revision ${String(dataRevision)}`
    );
  }
  if (declaredTotal === undefined) {
    state.declaredTotals.set(revisionKey, chunk.total);
  }
  if (
    !Number.isInteger(chunk.index) ||
    chunk.index < 0 ||
    chunk.index >= chunk.total
  ) {
    recordViolation(
      state,
      id,
      ContentViolationKind.ChunkIndexOutOfRange,
      `index ${chunk.index} of total ${chunk.total}`
    );
    return false;
  }

  const key = `${revisionKey}#${chunk.total}`;
  let accumulator = state.accumulators.get(key);
  if (!accumulator) {
    if (state.accumulators.size >= MAX_TRACKED_CHUNK_SEQUENCES) {
      recordViolation(
        state,
        id,
        ContentViolationKind.ChunkTrackingOverflow,
        `refused to track a ${chunk.total}-chunk sequence beyond ${MAX_TRACKED_CHUNK_SEQUENCES} in flight`
      );
      return false;
    }
    const reserveSample = isSampleEligible(state, id);
    accumulator = {
      total: chunk.total,
      chunkDigests: new Map(),
      relations: zeroRelations(),
      replicatedSeen: false,
      metadataKeys: 0,
      payloadBytes: 0,
      sampleParts: reserveSample ? new Map() : null,
    };
    if (reserveSample) {
      state.pendingSampleSessions += 1;
    }
    state.accumulators.set(key, accumulator);
  }
  const serialized = JSON.stringify(session);
  const chunkDigest = digestOf(serialized);
  const priorDigest = accumulator.chunkDigests.get(chunk.index);
  if (priorDigest !== undefined) {
    recordChunkRepeat(state, id, chunk, priorDigest, chunkDigest);
    return false;
  }
  accumulator.chunkDigests.set(chunk.index, chunkDigest);
  mergeChunkRelations(state, id, accumulator, countRelations(session));
  accumulator.metadataKeys = Math.max(
    accumulator.metadataKeys,
    countMetadataKeys(session)
  );
  const chunkBytes = Buffer.byteLength(serialized, "utf8");
  accumulator.payloadBytes += chunkBytes;
  if (accumulator.sampleParts) {
    accumulator.sampleParts.set(chunk.index, session);
    state.pendingSampleBytes += chunkBytes;
    if (
      state.sampleBytes + state.pendingSampleBytes >
      READBACK_SAMPLE_MAX_BYTES
    ) {
      releaseSampleReservation(state, accumulator, true);
    }
  }

  if (accumulator.chunkDigests.size < accumulator.total) {
    return false;
  }
  finishAssembly(state, id, dataRevision, key, accumulator);
  return true;
}

function finishAssembly(
  state: ContentState,
  id: string,
  dataRevision: number | null,
  key: string,
  accumulator: ChunkAccumulator
): void {
  const ordered: string[] = [];
  for (let index = 0; index < accumulator.total; index++) {
    const digest = accumulator.chunkDigests.get(index);
    if (digest === undefined) {
      recordViolation(
        state,
        id,
        ContentViolationKind.ChunkIndexOutOfRange,
        `assembled ${accumulator.total} chunks with index ${index} absent`
      );
      releaseSampleReservation(state, accumulator, false);
      state.accumulators.delete(key);
      return;
    }
    ordered.push(digest);
  }
  if (accumulator.sampleParts) {
    const parts = accumulator.sampleParts;
    const body = {
      externalSessionId: id,
      chunkTotal: accumulator.total,
      chunks: ordered.map((_digest, index) => parts.get(index)),
    };

    releaseSampleReservation(state, accumulator, false);
    retainSampleBody(state, id, body, accumulator.payloadBytes);
  }
  commitDelivery(state, {
    externalSessionId: id,
    dataRevision,
    chunkTotal: accumulator.total,
    relations: accumulator.relations,
    metadataKeys: accumulator.metadataKeys,
    contentDigest: digestOf(ordered.join("|")),
    payloadBytes: accumulator.payloadBytes,
  });

  state.accumulators.delete(key);
}

function resolveDataRevision(
  state: ContentState,
  id: string,
  declared: unknown
): number | null {
  if (declared === undefined || declared === null) {
    return null;
  }
  if (
    typeof declared === "number" &&
    Number.isInteger(declared) &&
    declared >= 1
  ) {
    return declared;
  }
  recordViolation(
    state,
    id,
    ContentViolationKind.DataRevisionInvalid,
    `dataRevision ${String(declared)} is not a usable revision`
  );
  return null;
}

export function recordSessionContent(
  state: ContentState,
  session: Record<string, unknown>,
  chunk: { index: number; total: number } | null
): void {
  const id =
    typeof session.externalSessionId === "string" &&
    session.externalSessionId.length > 0
      ? session.externalSessionId
      : "unknown-session";
  const missing = missingRequiredFields(session);
  if (missing.length > 0) {
    recordViolation(
      state,
      id,
      ContentViolationKind.MissingRequiredField,
      missing.join(",")
    );
  }
  const missingRelations = missingRequiredRelations(session);
  if (missingRelations.length > 0) {
    recordViolation(
      state,
      id,
      ContentViolationKind.MissingRequiredRelation,
      `${missingRelations.join(",")} absent (an empty array is legitimate, an absent key is not)`
    );
  }
  const dataRevision = resolveDataRevision(state, id, session.dataRevision);
  if (chunk) {
    recordChunk(state, id, session, dataRevision, chunk);
    return;
  }
  recordWholeSession(state, id, session, dataRevision);
}

export function recordBatchViolation(
  state: ContentState,
  kind: ContentViolationKind,
  detail: string
): void {
  recordViolation(state, BATCH_SCOPED_VIOLATION_ID, kind, detail);
}

export function buildReadBackResponse(state: ContentState): ReadBackResponse {
  const index: ReadBackEntry[] = [];
  for (const [id, content] of state.delivered) {
    index.push({
      externalSessionId: id,
      contentDigest: content.contentDigest,
      relations: content.relations,
      metadataKeys: content.metadataKeys,
      payloadBytes: content.payloadBytes,
      deliveries: content.deliveries,
    });
  }
  index.sort((a, b) =>
    a.externalSessionId.localeCompare(b.externalSessionId, "en")
  );
  const sample = [...state.sampleBodies].map(
    ([externalSessionId, session]) => ({
      externalSessionId,
      session,
    })
  );
  return {
    index,

    violations: state.violations,
    violationCount: state.violationCount,
    sample,
    sampleBytes: state.sampleBytes,
    sampleTruncated: state.sampleTruncated,
  };
}
