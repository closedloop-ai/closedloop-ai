import { deriveBilledModels } from "@repo/api/src/agent-session-billed-models";
import { DEFAULT_HUMAN_ACTOR_COLOR_TOKEN } from "@repo/api/src/agent-session-user-color";
import type {
  SessionLinkedArtifact,
  SyncedAgentSessionEvent,
  TokenEventCostPoint,
} from "@repo/api/src/types/agent-session";
import { SESSION_DETAIL_EVENT_MAX_ROWS } from "@repo/api/src/types/agent-session-detail-limits";
import type { TranscriptAvailabilitySummary } from "@repo/api/src/types/desktop-transcripts";
import type { SyncedArtifactRef } from "@repo/api/src/types/session-artifact-link";
import { isHeadlessEntrypoint } from "@repo/lib/session-trace/headless";
import { sessionHasParsedTranscript } from "@repo/lib/session-trace/transcript";
import {
  buildActivitySegments,
  toActivitySegmentTokenEvents,
} from "@repo/lib/sessions/activity-segment-aggregation";
import { projectAgentSessionTurnItemsFromEvents } from "@repo/lib/sessions/agent-session-detail-projection";
import {
  DESKTOP_LOCAL_SESSION_AUTHOR_LABEL,
  type SharedAgentSessionDetail,
  type SharedAgentSessionListItem,
} from "../../shared/shared-agent-sessions-contract.js";
import type { SyncedAgentSession } from "../agent-sync/agent-session-sync-contract.js";
import type { SessionEventCounts } from "../agent-sync/agent-session-sync-source.js";
import { projectLocalLinkedArtifacts } from "./local-linked-artifacts.js";

export function boundDetailEvents(rows: readonly SyncedAgentSessionEvent[]): {
  events: SyncedAgentSessionEvent[];
  truncation: DetailEventTruncation;
} {
  return {
    events: rows.slice(0, SESSION_DETAIL_EVENT_MAX_ROWS),
    truncation:
      rows.length > SESSION_DETAIL_EVENT_MAX_ROWS
        ? { eventsTruncated: true }
        : {},
  };
}

export function mapDetail(input: {
  session: SyncedAgentSession;
  listItem: SharedAgentSessionListItem;
  events: SyncedAgentSessionEvent[];
  truncation: DetailEventTruncation;
  wholeRunEventCounts?: SessionEventCounts;
  tokenEvents?: TokenEventCostPoint[];
  transcripts?: TranscriptAvailabilitySummary[];

  branchArtifactId?: string;
  /**
   * ISS-5617: the session's `closedloop_artifact` refs, read on their own
   * ({@link AgentSessionSyncSource.loadSessionDocumentArtifactRefs}).
   * Present, these are the refs the "Linked artifacts" row is folded from and,
   * unless `documentArtifactRefsTruncated`, the row can state a total. Omitted
   * (a source that cannot answer), the fold falls back to the synced
   * `session.artifactRefs` and no total is claimed.
   */
  documentArtifactRefs?: readonly SyncedArtifactRef[];

  documentArtifactRefsTruncated?: boolean;
}): SharedAgentSessionDetail {
  const {
    session,
    listItem,
    events,
    truncation,
    wholeRunEventCounts,
    tokenEvents,
    transcripts,
    branchArtifactId,
    documentArtifactRefs,
    documentArtifactRefsTruncated,
  } = input;

  const activitySegments = buildActivitySegments(
    session.activitySegmentRows ?? [],
    toActivitySegmentTokenEvents(session.tokenEvents ?? [])
  );

  // Prefer the caller's document read over `session.artifactRefs`, which the
  // sync producer cut to 100 refs until ISS-14597: folding that served at most
  // 50 of a 60-link session AND reported 50 as the total (codex review). `refsAreComplete` is what decides whether a total may be

  const { linkedArtifacts, refsAreComplete } = foldLinkedArtifacts({
    session,
    documentArtifactRefs,
    documentArtifactRefsTruncated,
  });
  return {
    ...listItem,

    ...(wholeRunEventCounts
      ? {
          toolUseCount: wholeRunEventCounts.toolUseCount,
          toolCallsTotal: wholeRunEventCounts.toolUseCount,
          errorCount: wholeRunEventCounts.errorCount,
        }
      : {}),

    ...(transcripts ? { transcripts } : {}),

    ...(branchArtifactId ? { branchArtifactId } : {}),
    metadata: session.metadata ?? null,

    sourceArtifactId: null,

    sourceLoopId: null,
    models: deriveBilledModels(session.tokenUsageByModel),
    tokenUsageByModel: session.tokenUsageByModel,
    attribution: session.attribution ?? null,
    agents: session.agents,
    events,
    ...truncation,
    ...projectTokenEventCostPoints(truncation, tokenEvents),

    ...projectTraceScalarTruncation({
      eventsTruncated: truncation.eventsTruncated === true,
      metadata: session.metadata,
      autonomy: listItem.autonomy,
      steeringEpisodes: listItem.steeringEpisodes,
    }),

    tracePhaseSources: session.tracePhaseSources ?? undefined,
    throttleSources: session.throttleSources ?? undefined,
    correctionSources: session.correctionSources ?? undefined,

    activitySegmentRows: session.activitySegmentRows ?? undefined,

    ...(activitySegments.length > 0 ? { activitySegments } : {}),

    ...(linkedArtifacts.length > 0 ? { linkedArtifacts } : {}),

    ...(refsAreComplete && linkedArtifacts.length > 0
      ? { linkedArtifactsTotal: linkedArtifacts.length }
      : {}),
    turnItems: projectAgentSessionTurnItemsFromEvents({
      sessionId: session.externalSessionId,
      harness: session.harness ?? "unknown",
      primaryModel: session.model ?? null,
      humanActor: {
        name: DESKTOP_LOCAL_SESSION_AUTHOR_LABEL,
        color: DEFAULT_HUMAN_ACTOR_COLOR_TOKEN,
      },
      agents: session.agents,
      events,
      metadata: session.metadata,
      tokenUsageByModel: session.tokenUsageByModel,
      // ISS-5075: a prefix's last turns would price spend that belongs to
      // events past it; the renderer prices the stream once it has paged it.
      ...(truncation.eventsTruncated ? {} : { tokenEvents }),
    }),
  };
}

type DetailEventTruncation = Pick<SharedAgentSessionDetail, "eventsTruncated">;

type TraceScalarTruncation = Pick<
  SharedAgentSessionDetail,
  "autonomyTruncated" | "steeringEpisodesTruncated"
>;

export function projectTraceScalarTruncation(input: {
  eventsTruncated: boolean;
  metadata: SyncedAgentSession["metadata"];
  autonomy: number | null | undefined;
  steeringEpisodes: number | null | undefined;
}): TraceScalarTruncation {
  if (!input.eventsTruncated) {
    return {};
  }
  const metadata = asMetadataRecord(input.metadata);
  const humanTurnsAreEventDerived = !(
    isHeadlessEntrypoint(entrypointFromMetadata(metadata)) ||
    sessionHasParsedTranscript(metadata)
  );
  return {
    ...(input.autonomy == null ? {} : { autonomyTruncated: true as const }),
    ...(input.steeringEpisodes != null && humanTurnsAreEventDerived
      ? { steeringEpisodesTruncated: true as const }
      : {}),
  };
}

function asMetadataRecord(
  metadata: SyncedAgentSession["metadata"]
): Record<string, unknown> | null {
  return metadata && typeof metadata === "object" && !Array.isArray(metadata)
    ? (metadata as Record<string, unknown>)
    : null;
}

function entrypointFromMetadata(
  metadata: Record<string, unknown> | null
): string | null {
  const entrypoint = metadata?.entrypoint;
  return typeof entrypoint === "string" ? entrypoint : null;
}

function foldLinkedArtifacts(input: {
  session: SyncedAgentSession;
  documentArtifactRefs?: readonly SyncedArtifactRef[];
  documentArtifactRefsTruncated?: boolean;
}): {
  linkedArtifacts: SessionLinkedArtifact[];
  refsAreComplete: boolean;
} {
  const { session, documentArtifactRefs, documentArtifactRefsTruncated } =
    input;
  if (documentArtifactRefs === undefined) {
    return {
      linkedArtifacts: projectLocalLinkedArtifacts(session.artifactRefs),
      refsAreComplete: false,
    };
  }
  return {
    linkedArtifacts: projectLocalLinkedArtifacts(documentArtifactRefs),
    refsAreComplete: documentArtifactRefsTruncated !== true,
  };
}

function projectTokenEventCostPoints(
  truncation: DetailEventTruncation,
  tokenEvents: TokenEventCostPoint[] | undefined
): Pick<SharedAgentSessionDetail, "tokenEventCostPoints"> {
  return truncation.eventsTruncated && tokenEvents
    ? { tokenEventCostPoints: tokenEvents }
    : {};
}
