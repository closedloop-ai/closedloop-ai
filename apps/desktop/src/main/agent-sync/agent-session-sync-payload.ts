import {
  MAX_SYNCED_ACTIVITY_SEGMENTS,
  MAX_SYNCED_COMPONENT_USAGE,
  type SyncedComponentUsage,
} from "@repo/api/src/types/agent-session";
import { SYNC_DECOMPRESSED_CHUNK_TARGET_BYTES } from "@repo/api/src/types/agent-session-sync-limits";
import {
  compactAgentMetadataForPreview,
  MetadataContentPolicy,
} from "@repo/lib/agent-sessions/metadata-preview";
import { canUseSingleChunk } from "./agent-session-sync-chunk-builders.js";
import {
  appendPaginatedChunks,
  appendRequiredStreamChunks,
  CHUNK_MARKER_SIZE_RESERVE,
  remainingChunkByteBudget,
  withinDecompressedCeiling,
} from "./agent-session-sync-chunk-packer.js";
import {
  componentUsageGroupRowCount,
  componentUsageWireKey,
  groupComponentUsageByComponent,
} from "./agent-session-sync-component-usage-identity.js";
import { collectComponentUsageParts } from "./agent-session-sync-component-usage-parts.js";
import {
  identitySyncPayloadSizer,
  type SyncPayloadSizer,
} from "./agent-session-sync-compression.js";
import type {
  AgentSessionSyncBatch,
  SyncedAgentSession,
} from "./agent-session-sync-contract.js";
import {
  chunkWithBoundedMetadata,
  compactSessionMetadataForSync,
} from "./agent-session-sync-metadata.js";
import {
  canPaginatePrLists,
  markPrListContinuations,
  paginatedPrListStreams,
  prListsCausedTheSplitFailure,
  sessionWithoutPrLists,
} from "./agent-session-sync-pr-ref-chunking.js";
import {
  appendArtifactRefPages,
  markArtifactRefContinuations,
} from "./artifact-ref-sync-pages.js";
import {
  appendMonitoredActivityPages,
  exceedsMonitoredActivitySyncPage,
  type MonitoredActivityPageItem,
  markMonitoredActivityPagesPartial,
  monitoredActivityPageItems,
  sessionWithoutMonitoredActivity,
} from "./monitored-activity-sync-pages.js";
import {
  appendLaterOperationEvidencePages,
  needsOperationEvidencePages,
  operationEvidenceChunkBuilders,
  sessionOperationEvidencePages,
  stampChunkMetadata,
} from "./operation-evidence-sync-pages.js";

export type PreparedAgentSessionPayload = (
  | {
      kind: "session";
      session: SyncedAgentSession;
      payloadBytes: number;
    }
  | {
      kind: "chunked";
      sessionId: string;
      firstChunk: SyncedAgentSession;
      remainingChunks: SyncedAgentSession[];
      payloadBytes: number;
      firstChunkBytes: number;
      chunkCount: number;
    }
  | {
      kind: "dead-letter";
      sessionId: string;
      payloadBytes: number;
    }
) & {
  unsendableComponentUnits?: UnsendableComponentUnits;
};

export type AgentSessionPayloadPreparer = {
  (
    sessions: SyncedAgentSession[],
    maxBytes: number,

    compress?: boolean,

    activityChunkingSupported?: boolean,

    contentPolicy?: MetadataContentPolicy,
    prRefChunkingSupported?: boolean,
    operationEvidenceUnboundedPaging?: boolean
  ): Promise<PreparedAgentSessionPayload[]>;
  dispose?: () => void | Promise<void>;
};

const DEFAULT_SYNC_CONTENT_POLICY = MetadataContentPolicy.Omit;

export function estimateSessionPayloadBytes(
  session: SyncedAgentSession,
  sizer: SyncPayloadSizer = identitySyncPayloadSizer
): number {
  return sizer.byteLength(session);
}

export function estimateAgentSessionSyncBatchBytes(
  batch: AgentSessionSyncBatch,
  sizer: SyncPayloadSizer = identitySyncPayloadSizer
): number {
  return sizer.byteLength(batch);
}

export function prepareAgentSessionPayload(
  session: SyncedAgentSession,
  maxBytes: number,
  sizer: SyncPayloadSizer = identitySyncPayloadSizer,

  maxDecompressedBytes: number = SYNC_DECOMPRESSED_CHUNK_TARGET_BYTES,

  activityChunkingSupported = false,

  contentPolicy: MetadataContentPolicy = DEFAULT_SYNC_CONTENT_POLICY,
  prRefChunkingSupported = false,
  operationEvidenceUnboundedPaging = false
): PreparedAgentSessionPayload {
  const sanitized = sanitizeSessionForSync(session, contentPolicy);
  const payloadBytes = estimateSessionPayloadBytes(sanitized, sizer);
  if (
    payloadBytes <= maxBytes &&
    !exceedsComponentUsagePayloadCap(sanitized) &&
    !exceedsMonitoredActivitySyncPage(sanitized) &&
    !needsOperationEvidencePages(sanitized) &&
    withinDecompressedCeiling(sanitized, sizer, maxDecompressedBytes)
  ) {
    return { kind: "session", session: sanitized, payloadBytes };
  }

  let unsendableUnits: UnsendableComponentUnits | undefined;
  const captureUnsendableUnits = (units: UnsendableComponentUnits): void => {
    unsendableUnits = units;
  };

  const chunks = chunkOversizedSession(
    sanitized,
    maxBytes,
    sizer,
    maxDecompressedBytes,
    activityChunkingSupported,
    captureUnsendableUnits,
    prRefChunkingSupported,
    operationEvidenceUnboundedPaging
  );
  if (chunks.length > 0) {
    return withUnsendableComponentUnits(
      chunkedResult(sanitized, chunks, payloadBytes, sizer),
      unsendableUnits
    );
  }

  // paginated, so a tiling row too large for any part makes the CAPABLE path
  // return [] as well. Either way the return above is [], and

  //     capable one (ISS-9865) a tiling row did not fit any part.

  const hasTiling = (sanitized.activitySegmentRows?.length ?? 0) > 0;

  const stripTiling = hasTiling;

  const withoutTiling = stripTiling
    ? sessionWithoutTiling(sanitized)
    : sanitized;
  if (stripTiling) {
    const withoutTilingBytes = estimateSessionPayloadBytes(
      withoutTiling,
      sizer
    );
    if (
      withoutTilingBytes <= maxBytes &&
      !exceedsComponentUsagePayloadCap(withoutTiling) &&
      !exceedsMonitoredActivitySyncPage(withoutTiling) &&
      !needsOperationEvidencePages(withoutTiling) &&
      withinDecompressedCeiling(withoutTiling, sizer, maxDecompressedBytes)
    ) {
      return {
        kind: "session",
        session: withoutTiling,
        payloadBytes: withoutTilingBytes,
      };
    }
    const fallbackChunks = chunkOversizedSession(
      withoutTiling,
      maxBytes,
      sizer,
      maxDecompressedBytes,

      false,
      captureUnsendableUnits,
      prRefChunkingSupported,
      operationEvidenceUnboundedPaging
    );
    if (fallbackChunks.length > 0) {
      return withUnsendableComponentUnits(
        chunkedResult(withoutTiling, fallbackChunks, payloadBytes, sizer),
        unsendableUnits
      );
    }
  }

  const metadataDegradeBase = activityChunkingSupported
    ? sanitized
    : withoutTiling;
  const degraded = chunkWithBoundedMetadata(
    metadataDegradeBase,

    remainingChunkByteBudget(
      {
        ...sessionWithoutMonitoredActivity(metadataDegradeBase),

        operationEvidence:
          sessionOperationEvidencePages(metadataDegradeBase).first,
        metadata: undefined,
        events: [],
        tokenEvents: [],
        activitySegmentRows: [],
        components: [],
        chunk: CHUNK_MARKER_SIZE_RESERVE,
      },
      maxBytes,
      sizer,
      maxDecompressedBytes
    ),
    (candidate) =>
      chunkOversizedSession(
        candidate,
        maxBytes,
        sizer,
        maxDecompressedBytes,
        activityChunkingSupported,
        captureUnsendableUnits,
        prRefChunkingSupported,
        operationEvidenceUnboundedPaging
      )
  );
  if (degraded) {
    return withUnsendableComponentUnits(
      chunkedResult(metadataDegradeBase, degraded, payloadBytes, sizer),
      unsendableUnits
    );
  }

  return {
    kind: "dead-letter",
    sessionId: sanitized.externalSessionId,
    payloadBytes,
  };
}

function chunkedResult(
  session: SyncedAgentSession,
  chunks: SyncedAgentSession[],
  payloadBytes: number,
  sizer: SyncPayloadSizer
): PreparedAgentSessionPayload {
  const [firstChunk, ...remainingChunks] = chunks;
  return {
    kind: "chunked",
    sessionId: session.externalSessionId,
    firstChunk,
    remainingChunks,
    payloadBytes,
    firstChunkBytes: estimateSessionPayloadBytes(firstChunk, sizer),
    chunkCount: chunks.length,
  };
}

export function sanitizeSessionForSync(
  session: SyncedAgentSession,
  contentPolicy: MetadataContentPolicy
): SyncedAgentSession {
  const { priority, ...rest } = session;
  return {
    ...rest,
    ...(priority ? { priority } : {}),

    metadata: compactSessionMetadataForSync(session.metadata, contentPolicy, {
      hasTokenEvents: (session.tokenEvents?.length ?? 0) > 0,
    }),
    agents: session.agents.map(({ task: _task, ...agent }) => ({
      ...agent,
      metadata: compactAgentMetadataForPreview(agent.metadata, contentPolicy),
    })),
    events: session.events.map((event) => ({
      externalEventId: event.externalEventId,
      agentExternalId: event.agentExternalId,
      eventType: event.eventType,
      toolName: event.toolName,
      createdAt: event.createdAt,
    })),
  };
}

/**
 * Split an oversized session into multiple chunks, each within the byte cap.
 * Every chunk replicates the full session metadata, agents, and token usage;
 * the large per-row streams — `events`, (FEA-2730) `tokenEvents`, and
 * (ISS-4541) `activitySegmentRows` — are paginated across chunks, with each
 * chunk carrying a disjoint slice of exactly one stream and the others emptied.
 * All three streams merge idempotently cloud-side, so distributing their rows
 * across chunks is safe. When the session carries no tokenEvents (and no
 * paginated tiling), event chunks keep their original
 * `{ ...session, events: slice }` shape (no empty tokenEvents key), preserving
 * the pre-FEA-2730 chunking contract.
 *
 * ISS-4541: `activitySegmentRows` is paginated as a third stream ONLY when
 * `activityChunkingSupported` (the server advertised
 * `agentSessionSyncActivityChunking` and will merge the parts additively). When
 * NOT supported the tiling rides the base whole (`...session`) exactly as
 * before, so an oversized base yields no chunk at all (never a silent
 * truncation) — and ISS-9865 added a second way to reach that empty return
 * under the capability, a tiling row no part can hold. Either way the CALLER degrades rather than
 * dead-letters; see `prepareAgentSessionPayload`'s bounded fallback.
 * Splitting on segment
 * BOUNDARIES (each row a `[startMs, endMs)` span with a unique startMs) keeps
 * every part a valid non-overlapping sub-tiling; the receiver's replace-on-open
 * + append-idempotent merge keys on `(agentSessionId, startMs)`, so a stale
 * partial set can never collide with a newer sequence (the chunk `{index,total}`
 * marker + the tiling's own `dataRevision`/`classifierVersion` are the
 * consistency dimensions the cloud gate uses).
 *
 * ISS-6884: `components` is paginated as a FOURTH stream once the set exceeds
 * `MAX_SYNCED_COMPONENT_USAGE` — the per-payload wire cap that was previously
 * applied as a permanent population cap at the reader. Its pagination unit is a
 * whole `(componentKind, componentKey)` group, because the cloud prune deletes a
 * PRESENT group's omitted branch buckets but leaves an ABSENT group untouched;
 * whole-group parts therefore merge correctly on any server version, so unlike
 * the tiling this stream needs no negotiated capability.
 *
 * ISS-9860: the monitored-session activity carriers are paginated as their own
 * stream whenever the session carries any: regular refs stay on every part with
 * the carrier stripped, activity-only refs leave the base, and each page puts at
 * most `MONITORED_ACTIVITY_SYNC_PAGE_EVENTS` distinct events back on the refs of
 * the targets it names. Sealed by measurement, degradable when a page cannot fit;
 * see `monitored-activity-sync-pages.ts`.
 *
 * Returns [] when metadata alone exceeds the cap (or a required stream holds an
 * item no part can carry), because no valid chunk can be produced without changing the
 * outbound session contract.
 *
 * FEA-4152: each chunk must satisfy BOTH the compressed wire cap (`maxBytes`)
 * AND the server's decompressed-size ceiling (`maxDecompressedBytes`). Under
 * gzip a chunk can pack many rows under the compressed cap yet decompress past
 * the ceiling; bounding both keeps every emitted chunk acceptable to the route.
 */
export function chunkOversizedSession(
  session: SyncedAgentSession,
  maxBytes: number,
  sizer: SyncPayloadSizer = identitySyncPayloadSizer,
  maxDecompressedBytes: number = SYNC_DECOMPRESSED_CHUNK_TARGET_BYTES,
  activityChunkingSupported = false,

  onUnsendableComponentUnits?: (units: UnsendableComponentUnits) => void,
  prRefChunkingSupported = false,
  operationEvidenceUnboundedPaging = false
): SyncedAgentSession[] {
  // ISS-14597: a split session's refs ride pages of their own, never every
  // part, so the cloud processes each ref once. Activity-only refs ride the
  // monitored pages instead, so with no other ref there is no ref page to
  // carry `prRefs` and the empty ref set, and every part carries them.
  const paginateArtifactRefs =
    (sessionWithoutMonitoredActivity(session).artifactRefs?.length ?? 0) > 0;
  const split = (paginatePrLists: boolean) =>
    chunkSessionStreams(
      session,
      maxBytes,
      sizer,
      maxDecompressedBytes,
      activityChunkingSupported,
      {
        paginatePrLists,
        paginateArtifactRefs,
        onUnsendableComponentUnits,
        prRefChunkingSupported,
        operationEvidenceUnboundedPaging,
      }
    );
  const unpagedLists = split(false);
  if (
    unpagedLists.length > 0 ||
    !canPaginatePrLists(session, prRefChunkingSupported)
  ) {
    return unpagedLists;
  }
  // Paginate the PR lists ONLY if they are the reason — the probe below
  // carries no unsendable-unit sink, because it is a measurement and ships
  // nothing.
  const withoutPrLists = chunkSessionStreams(
    sessionWithoutPrLists(session),
    maxBytes,
    sizer,
    maxDecompressedBytes,
    activityChunkingSupported,
    {
      paginatePrLists: false,
      paginateArtifactRefs,
      prRefChunkingSupported: false,
      operationEvidenceUnboundedPaging,
    }
  );
  return prListsCausedTheSplitFailure(withoutPrLists) ? split(true) : [];
}

function chunkSessionStreams(
  session: SyncedAgentSession,
  maxBytes: number,
  sizer: SyncPayloadSizer,
  maxDecompressedBytes: number,
  activityChunkingSupported: boolean,
  options: {
    paginatePrLists: boolean;
    paginateArtifactRefs?: boolean;
    onUnsendableComponentUnits?: (units: UnsendableComponentUnits) => void;
    prRefChunkingSupported: boolean;
    operationEvidenceUnboundedPaging: boolean;
  }
): SyncedAgentSession[] {
  const {
    paginatePrLists,
    paginateArtifactRefs = false,
    onUnsendableComponentUnits,
    prRefChunkingSupported,
    operationEvidenceUnboundedPaging,
  } = options;
  const tokenEvents = session.tokenEvents ?? [];
  const hasTokenEvents = tokenEvents.length > 0;

  const activitySegmentRows = session.activitySegmentRows ?? [];
  const paginateActivitySegments =
    activityChunkingSupported && activitySegmentRows.length > 0;

  const paginateComponents = exceedsComponentUsagePayloadCap(session);

  const monitoredActivityItems = monitoredActivityPageItems(session);
  const paginateMonitoredActivity = monitoredActivityItems.length > 0;
  const { evidencePages, builders } = operationEvidenceChunkBuilders(
    session,
    {
      hasTokenEvents,
      activitySegments: paginateActivitySegments,
      components: paginateComponents,
      prLists: paginatePrLists,
      monitoredActivity: paginateMonitoredActivity,
      artifactRefs: paginateArtifactRefs,
    },
    { maxBytes, sizer, maxDecompressedBytes },
    operationEvidenceUnboundedPaging
  );
  const {
    buildEventChunk,
    buildTokenEventChunk,
    buildActivitySegmentChunk,
    buildComponentUsageChunk,
    buildPrRefChunk,
    buildPrChunk,
    buildMonitoredActivityChunk,
    buildOperationEvidencePageChunk,
    buildArtifactRefChunk,
  } = builders;
  const componentUsageParts = collectComponentUsageParts({
    session,
    paginate: paginateComponents,
    buildComponentUsageChunk,
    maxBytes,
    sizer,
    maxDecompressedBytes,
  });

  const baseSession = buildEventChunk([]);
  if (
    estimateSessionPayloadBytes(baseSession, sizer) > maxBytes ||
    !withinDecompressedCeiling(baseSession, sizer, maxDecompressedBytes)
  ) {
    return [];
  }
  if (
    canUseSingleChunk(
      session.events.length,
      [
        hasTokenEvents,
        paginateActivitySegments,
        paginateComponents,
        paginateMonitoredActivity,
        paginatePrLists,
        paginateArtifactRefs,
      ],
      evidencePages.later.length
    )
  ) {
    return stampChunkMetadata([baseSession]);
  }

  const chunks: SyncedAgentSession[] = [];

  // `appendRequiredStreamChunks` for why each one failing dead-letters.
  if (
    !appendRequiredStreamChunks(chunks, {
      events: session.events,
      buildEventChunk,
      activitySegmentRows: paginateActivitySegments ? activitySegmentRows : [],
      buildActivitySegmentChunk,
      maxActivityRowsPerChunk: MAX_SYNCED_ACTIVITY_SEGMENTS,
      ...paginatedPrListStreams(session, paginatePrLists),
      buildPrRefChunk,
      buildPrChunk,
      maxBytes,
      sizer,
      maxDecompressedBytes,
    })
  ) {
    return [];
  }
  // ISS-14597: required like the PR lists, and before the monitored pages that
  // merge onto ref page 0.
  if (
    !appendArtifactRefPages(chunks, session, {
      paginate: paginateArtifactRefs,
      carriersPaged: paginateMonitoredActivity,
      buildPage: buildArtifactRefChunk,
      maxBytes,
      sizer,
      maxDecompressedBytes,
    })
  ) {
    return [];
  }

  // and the token events. Degradable like both of those: an event whose page
  // cannot fit stops the stream, keeping the pages already built, and because
  // the items are newest first the tail dropped is the oldest. Nothing defers
  // that tail — the next hydration pages the same carriers identically — so the
  // pages that DO ship are stamped `Partial`, and the cloud records the prefix
  // as incomplete evidence rather than as the whole set. When NO page ships
  // there is no carrier left to carry that stamp, so the split fails and the

  if (
    paginateMonitoredActivity &&
    appendMonitoredActivityStream(chunks, monitoredActivityItems, {
      buildPage: buildMonitoredActivityChunk,
      maxBytes,
      sizer,
      maxDecompressedBytes,
    }) === MonitoredActivityStreamOutcome.NothingShipped
  ) {
    return [];
  }

  // Degrades like token events rather than dead-lettering: when a group is too
  // large for a part on its own, the parts already built still ship.

  // dead-letter a session whose events and tiling synced fine. The packer stops
  // at that group, and the groups after it are NOT deferred (ISS-6884, codex

  // re-packs the identical set and stops at the identical group.

  // The pre-ISS-6884 bounded prefix SKIPS a unit that does not fit and keeps
  // scanning, so it can deliver rows the chunk packer stops short of. Removing a
  // permanent truncation must never deliver less than the truncation did, so
  // compare the rows actually delivered against that prefix and redo the split
  // against the bounded session when it wins.
  if (paginateComponents) {
    const chunksBeforeComponents = chunks.length;
    appendPaginatedChunks(
      chunks,
      componentUsageParts.sendableUnits,
      maxBytes,
      buildComponentUsageChunk,
      sizer,
      maxDecompressedBytes,
      MAX_SYNCED_COMPONENT_USAGE,
      componentUsageGroupRowCount
    );
    const boundedChunks = boundedComponentUsageRetry(
      session,
      componentUsageParts.wireUnits,
      componentRowsIn(chunks, chunksBeforeComponents),
      {
        activityChunkingSupported,
        maxBytes,
        maxDecompressedBytes,
        prRefChunkingSupported,
        operationEvidenceUnboundedPaging,
        sizer,
      }
    );
    if (boundedChunks) {
      reportUnsendableComponentUnits(
        omittedComponentUnits(session, boundedChunks),
        onUnsendableComponentUnits
      );
      return boundedChunks;
    }
  }
  // Token events are keep-all/append-only and idempotent cloud-side. If one is
  // too large for a part, DEGRADE: keep the chunks already built and drop the
  // rest, rather than returning [] — which would dead-letter the whole session
  // and discard events/agents/metadata/tiling that synced fine.
  // appendPaginatedChunks appends greedily, so any token-event chunks that DID
  // fit are retained; the remainder resyncs on a later pass. (An event or
  // tiling row that cannot fit still dead-letters above.)
  if (hasTokenEvents) {
    appendPaginatedChunks(
      chunks,
      tokenEvents,
      maxBytes,
      buildTokenEventChunk,
      sizer,
      maxDecompressedBytes
    );
  }

  if (paginatePrLists && chunks.length === 0) {
    return [];
  }
  const committed = appendLaterOperationEvidencePages(
    chunks.length > 0 ? chunks : [baseSession],
    evidencePages.later,
    buildOperationEvidencePageChunk,
    {
      maxBytes,
      sizer,
      maxDecompressedBytes,
      unbounded: operationEvidenceUnboundedPaging,
    }
  );
  if (committed.length === 0) {
    return [];
  }
  markPrListContinuations(committed);
  markArtifactRefContinuations(committed);
  reportUnsendableComponentUnits(
    omittedComponentUnits(session, committed),
    onUnsendableComponentUnits
  );
  return stampChunkMetadata(committed);
}

function sessionWithoutTiling(session: SyncedAgentSession): SyncedAgentSession {
  const { activitySegmentRows: _omittedTiling, ...rest } = session;

  return { ...rest, activitySegmentRowsStripped: true };
}

function exceedsComponentUsagePayloadCap(session: SyncedAgentSession): boolean {
  return (session.components?.length ?? 0) > MAX_SYNCED_COMPONENT_USAGE;
}

function boundedComponentUsageRetry(
  session: SyncedAgentSession,
  units: readonly SyncedComponentUsage[][],
  deliveredRows: number,
  limits: {
    activityChunkingSupported: boolean;
    maxBytes: number;
    maxDecompressedBytes: number;
    prRefChunkingSupported: boolean;
    operationEvidenceUnboundedPaging: boolean;
    sizer: SyncPayloadSizer;
  }
): SyncedAgentSession[] | null {
  const boundedSession = sessionWithBoundedComponentUsage(session, units);
  if (deliveredRows >= (boundedSession.components?.length ?? 0)) {
    return null;
  }
  const boundedChunks = chunkOversizedSession(
    boundedSession,
    limits.maxBytes,
    limits.sizer,
    limits.maxDecompressedBytes,
    limits.activityChunkingSupported,
    undefined,
    limits.prRefChunkingSupported,
    limits.operationEvidenceUnboundedPaging
  );
  return boundedChunks.length > 0 ? boundedChunks : null;
}

function componentRowsIn(
  chunks: readonly SyncedAgentSession[],
  from: number
): number {
  let rows = 0;
  for (let index = from; index < chunks.length; index++) {
    rows += chunks[index].components?.length ?? 0;
  }
  return rows;
}

/**
 * ISS-6884 last resort: `session` with `components` reduced to the whole
 * (kind,key) groups ONE payload can carry — the pre-ISS-6884 bounded prefix.
 * Used only when the paginated stream delivered fewer rows than this prefix, so
 * that removing the permanent truncation can never deliver less than it did.
 *
 * A group that does not fit is SKIPPED rather than ending the scan, matching
 * the reader's own whole-group packing: breaking would permanently starve every
 * group ordered after the first over-budget one. The key is OMITTED (not `[]`)
 * when nothing fits, because an absent `components` is the cloud's "leave the
 * stored usage untouched" no-op and ships no useless key.
 */
function sessionWithBoundedComponentUsage(
  session: SyncedAgentSession,
  groups: readonly SyncedComponentUsage[][]
): SyncedAgentSession {
  const bounded: SyncedComponentUsage[] = [];
  for (const group of groups) {
    if (bounded.length + group.length <= MAX_SYNCED_COMPONENT_USAGE) {
      bounded.push(...group);
    }
  }
  if (bounded.length === 0) {
    const { components: _dropped, ...rest } = session;
    return rest;
  }
  return { ...session, components: bounded };
}

export function tilingStrippedSessionIds(
  sessions: readonly SyncedAgentSession[]
): string[] {
  return sessions
    .filter((session) => session.activitySegmentRowsStripped === true)
    .map((session) => session.externalSessionId);
}

export type UnsendableComponentUnits = {
  units: number;
  rows: number;
};

function omittedComponentUnits(
  session: SyncedAgentSession,
  chunks: readonly SyncedAgentSession[]
): UnsendableComponentUnits {
  const declared = groupComponentUsageByComponent(
    session.components,
    componentUsageWireKey
  );
  const deliveredKeys = new Set<string>();
  for (const chunk of chunks) {
    for (const usage of chunk.components ?? []) {
      deliveredKeys.add(componentUsageWireKey(usage));
    }
  }
  const omitted: UnsendableComponentUnits = { units: 0, rows: 0 };
  for (const unit of declared) {
    if (deliveredKeys.has(componentUsageWireKey(unit[0]))) {
      continue;
    }
    omitted.units += 1;
    omitted.rows += unit.length;
  }
  return omitted;
}

function reportUnsendableComponentUnits(
  units: UnsendableComponentUnits,
  report: ((units: UnsendableComponentUnits) => void) | undefined
): void {
  if (units.units > 0) {
    report?.(units);
  }
}

function withUnsendableComponentUnits(
  payload: PreparedAgentSessionPayload,
  units: UnsendableComponentUnits | undefined
): PreparedAgentSessionPayload {
  if (!units) {
    return payload;
  }
  return { ...payload, unsendableComponentUnits: units };
}

const MonitoredActivityStreamOutcome = {
  Shipped: "shipped",
  NothingShipped: "nothing_shipped",
} as const;
type MonitoredActivityStreamOutcome =
  (typeof MonitoredActivityStreamOutcome)[keyof typeof MonitoredActivityStreamOutcome];

/**
 * ISS-9860: pack the monitored pages and account for what did not fit. A tail
 * left behind stamps the pages that did ship `Partial`. `NothingShipped` is the
 * one case with no carrier left to carry that stamp — no page fit the cap —
 * and the caller fails the split rather than dropping them silently.
 */
function appendMonitoredActivityStream(
  chunks: SyncedAgentSession[],
  items: readonly MonitoredActivityPageItem[],
  limits: {
    buildPage: (page: MonitoredActivityPageItem[]) => SyncedAgentSession;
    maxBytes: number;
    sizer: SyncPayloadSizer;
    maxDecompressedBytes: number;
  }
): MonitoredActivityStreamOutcome {
  const chunksBeforePages = chunks.length;
  const shipped = appendMonitoredActivityPages(
    chunks,
    items,
    limits.buildPage,
    (chunk) =>
      estimateSessionPayloadBytes(chunk, limits.sizer) <= limits.maxBytes &&
      withinDecompressedCeiling(
        chunk,
        limits.sizer,
        limits.maxDecompressedBytes
      )
  );
  if (shipped === 0) {
    return MonitoredActivityStreamOutcome.NothingShipped;
  }
  if (shipped < items.length) {
    markMonitoredActivityPagesPartial(chunks, chunksBeforePages);
  }
  return MonitoredActivityStreamOutcome.Shipped;
}
