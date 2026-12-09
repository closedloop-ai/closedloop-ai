import type {
  SessionPR,
  SyncedComponentUsage,
} from "@repo/api/src/types/agent-session";
import type { SessionOperationEvidence } from "@repo/api/src/types/operation-claims";
import type { SyncedArtifactRef } from "@repo/api/src/types/session-artifact-link";
import {
  CHUNK_MARKER_SIZE_RESERVE,
  EXPANDED_EVIDENCE_CHUNK_MARKER_SIZE_RESERVE,
} from "./agent-session-sync-chunk-packer.js";
import type { SyncedAgentSession } from "./agent-session-sync-contract.js";
import { sessionWithoutPrLists } from "./agent-session-sync-pr-ref-chunking.js";
import {
  type MonitoredActivityPageItem,
  monitoredActivityPageRefs,
  sessionWithoutMonitoredActivity,
} from "./monitored-activity-sync-pages.js";

export type SessionChunkBuilders = {
  buildEventChunk: (slice: SyncedAgentSession["events"]) => SyncedAgentSession;
  buildTokenEventChunk: (
    slice: NonNullable<SyncedAgentSession["tokenEvents"]>
  ) => SyncedAgentSession;
  buildActivitySegmentChunk: (
    slice: NonNullable<SyncedAgentSession["activitySegmentRows"]>
  ) => SyncedAgentSession;
  buildComponentUsageChunk: (
    slice: SyncedComponentUsage[][]
  ) => SyncedAgentSession;
  buildPrRefChunk: (
    slice: NonNullable<SyncedAgentSession["prRefs"]>
  ) => SyncedAgentSession;
  buildPrChunk: (slice: SessionPR[]) => SyncedAgentSession;
  buildMonitoredActivityChunk: (
    page: MonitoredActivityPageItem[]
  ) => SyncedAgentSession;
  buildOperationEvidencePageChunk: (
    page: SessionOperationEvidence
  ) => SyncedAgentSession;
  buildArtifactRefChunk: (slice: SyncedArtifactRef[][]) => SyncedAgentSession;
};

/**
 * The per-stream chunk builders for one split, bound to which streams this
 * split is paginating.
 *
 * A paginated stream is stripped from the replicated base so each part carries
 * only its own slice. HOW it is stripped differs per stream, and the difference
 * is the contract with the cloud rather than a style choice:
 *   - `activitySegmentRows` is EMPTIED (`[]`) on the base, because the opening
 *     chunk's explicit empty tiling is what tells the receiver to replace the
 *     stored one before the slices append (ISS-4541).
 *   - `components` (ISS-6884) and the two PR lists, `prRefs` and `prs`
 *     (ISS-9859), are OMITTED. An absent key is the cloud's "this part makes no
 *     claim", while an explicit `[]` is a retraction: for PR refs it DELETES the
 *     session's links, which on a part that carries no slice would wipe them
 *     before the first slice landed.
 *   - the monitored-activity carriers (ISS-9860) are stripped off every regular
 *     ref and the activity-only refs are dropped, while `artifactRefs` itself
 *     stays an array: the regular refs are the session's reference set on every
 *     part, and a page puts one page of carriers back on the refs of the
 *     targets it names.
 *   - `artifactRefs` (ISS-14597) is OMITTED when it pages, and so is `prRefs`:
 *     the cloud derives prose PR links from a part's refs, so a part carrying
 *     `prRefs` without its refs would retract them. Each ref page carries the
 *     whole `prRefs`, or, when the PR lists page too, an empty continuation.
 *     A monitored page then carries only the refs of the targets it names.
 */
export function createChunkBuilders(
  session: SyncedAgentSession,
  paginating: {
    hasTokenEvents: boolean;
    activitySegments: boolean;
    components: boolean;
    prLists: boolean;
    monitoredActivity: boolean;
    artifactRefs: boolean;

    operationEvidencePageZero: SessionOperationEvidence | undefined;
    expandedEvidence?: boolean;
  }
): SessionChunkBuilders {
  const withChunkMarkerReserve = (
    chunk: SyncedAgentSession
  ): SyncedAgentSession => ({
    ...chunk,
    chunk: paginating.expandedEvidence
      ? EXPANDED_EVIDENCE_CHUNK_MARKER_SIZE_RESERVE
      : CHUNK_MARKER_SIZE_RESERVE,
  });
  const withoutMonitoredActivity = paginating.monitoredActivity
    ? sessionWithoutMonitoredActivity(session)
    : session;
  const withoutComponents = paginating.components
    ? sessionWithoutComponentUsage(withoutMonitoredActivity)
    : withoutMonitoredActivity;
  const withoutPrLists = paginating.prLists
    ? sessionWithoutPrLists(withoutComponents)
    : withoutComponents;
  const withoutRefs = paginating.artifactRefs
    ? sessionWithoutArtifactRefs(withoutPrLists)
    : withoutPrLists;
  const replicatedBase = paginating.operationEvidencePageZero
    ? {
        ...withoutRefs,
        operationEvidence: paginating.operationEvidencePageZero,
      }
    : withoutRefs;
  const baseFor = (
    overrides: Partial<SyncedAgentSession>
  ): SyncedAgentSession =>
    withChunkMarkerReserve({
      ...replicatedBase,
      ...(paginating.activitySegments ? { activitySegmentRows: [] } : {}),
      ...overrides,
    });

  const buildEventChunk = (
    slice: SyncedAgentSession["events"]
  ): SyncedAgentSession =>
    paginating.hasTokenEvents
      ? baseFor({ events: slice, tokenEvents: [] })
      : baseFor({ events: slice });
  return {
    buildEventChunk,
    buildTokenEventChunk: (slice) =>
      baseFor({ events: [], tokenEvents: slice }),
    buildActivitySegmentChunk: (slice) =>
      baseFor({ events: [], tokenEvents: [], activitySegmentRows: slice }),
    buildComponentUsageChunk: (slice) =>
      baseFor({ events: [], tokenEvents: [], components: slice.flat() }),

    buildPrRefChunk: (slice) =>
      baseFor({
        events: [],
        ...(paginating.hasTokenEvents ? { tokenEvents: [] } : {}),
        prRefs: slice,
        prRefsPaginated: false,
      }),

    buildPrChunk: (slice) =>
      baseFor({
        events: [],
        ...(paginating.hasTokenEvents ? { tokenEvents: [] } : {}),
        ...(session.prRefs === undefined ? {} : { prRefs: [] }),
        prs: slice,
        prRefsPaginated: false,
      }),

    buildMonitoredActivityChunk: (page) =>
      baseFor({
        events: [],
        tokenEvents: [],
        artifactRefs: monitoredActivityPageRefs(
          session,
          page,
          paginating.artifactRefs
        ),
        ...(paginating.artifactRefs ? { artifactRefsPaginated: true } : {}),
      }),
    // ISS-14597: built `false`, the wider value, so sizing reserves its bytes;
    // `markArtifactRefContinuations` flips every page after the first.
    buildArtifactRefChunk: (slice) =>
      baseFor({
        events: [],
        ...(paginating.hasTokenEvents ? { tokenEvents: [] } : {}),
        artifactRefs: slice.flat(),
        artifactRefsPaginated: false,
        ...refPagePrRefs(session, paginating.prLists),
      }),

    buildOperationEvidencePageChunk: (page) => {
      const { operationEvidence: _pageZero, ...part } = baseFor({
        events: [],
        ...(paginating.hasTokenEvents ? { tokenEvents: [] } : {}),
        operationEvidenceContinuation: page,
      });
      return part;
    },
  };
}

function sessionWithoutComponentUsage(
  session: SyncedAgentSession
): SyncedAgentSession {
  const { components: _omittedUsage, ...rest } = session;
  return rest;
}

export function canUseSingleChunk(
  eventCount: number,
  paginatedStreams: readonly boolean[],
  laterEvidencePages: number
): boolean {
  return (
    eventCount === 0 &&
    !paginatedStreams.some(Boolean) &&
    laterEvidencePages === 0
  );
}

/** `session` with `artifactRefs` and `prRefs` OMITTED; `prs` stays. */
function sessionWithoutArtifactRefs(
  session: SyncedAgentSession
): SyncedAgentSession {
  const { artifactRefs: _refs, prRefs: _prRefs, ...rest } = session;
  return rest;
}

function refPagePrRefs(
  session: SyncedAgentSession,
  prListsPaginated: boolean
): Partial<SyncedAgentSession> {
  if (prListsPaginated) {
    return { prRefs: [], prRefsPaginated: true };
  }
  return session.prRefs === undefined ? {} : { prRefs: session.prRefs };
}
