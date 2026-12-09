import { SESSION_DETAIL_EVENT_MAX_ROWS } from "@repo/api/src/types/agent-session-detail-limits";
import type { TranscriptAvailabilitySummary } from "@repo/api/src/types/desktop-transcripts";
import type { SharedAgentSessionDetail } from "../../shared/shared-agent-sessions-contract.js";
import { createSessionAttributionResolverCache } from "../agent-sync/agent-session-attribution.js";
import type { AgentSessionSyncSource } from "../agent-sync/agent-session-sync-source.js";
import { loadLocalTranscriptVerdicts } from "./local-transcript-cloud-sync.js";
import { outboxLookupWithoutPendingRead } from "./pending-outbox-lookup.js";
import { resolveSessionBranchRouteId } from "./session-branch-route.js";
import {
  boundDetailEvents,
  mapDetail,
} from "./shared-agent-session-detail-projection.js";
import {
  type GetSharedAgentSessionsOptions,
  mapListItem,
} from "./shared-agent-sessions-api.js";
import { coerceNonEmptyString } from "./shared-agent-sessions-query.js";
import { indexSessionsById } from "./synced-agent-session-index.js";

export async function getSharedAgentSessionDetail(
  source: AgentSessionSyncSource | null | undefined,
  id: unknown,
  options?: DetailProjectionOptions
): Promise<SharedAgentSessionDetail | null> {
  if (!source) {
    return null;
  }
  const sessionId = coerceNonEmptyString(id);
  if (!sessionId) {
    return null;
  }

  const cache = createSessionAttributionResolverCache();

  const loaded = await source.loadSyncedSessions([sessionId], cache, {
    eventRowCap: SESSION_DETAIL_EVENT_MAX_ROWS,
  });
  const session = indexSessionsById(loaded).get(sessionId);
  if (!session) {
    return null;
  }
  const tokenEvents = await source.loadSessionTokenEvents?.(sessionId);

  const transcripts = await resolveLocalTranscriptSummaries(
    session.externalSessionId,
    options?.resolveLocalTranscripts
  );

  const { events, truncation } = boundDetailEvents(session.events);
  const bounded = { ...session, events };

  const eventCounts = truncation.eventsTruncated
    ? await source.loadSessionEventCounts?.([sessionId])
    : undefined;

  // ISS-5617: the session's document links read on their own, so the "Linked
  // artifacts" row serves the complete set and can state a total it can back.
  // `loadSyncedSessions` cut `bounded.artifactRefs` to 100 refs until ISS-14597,
  // and folding that produced a row claiming "+44" for a 60-document session.

  const documentArtifactRefsRead =
    await source.loadSessionDocumentArtifactRefs?.(sessionId);
  const branchArtifactId = await resolveSessionBranchRouteId({
    source,
    sessionId,
    branch: bounded.branch,

    displayedRepositoryFullName: bounded.attribution?.repositoryFullName,
  });

  const transcriptVerdicts = await loadLocalTranscriptVerdicts(
    options?.computeTargetId ?? null,
    options?.loadTranscriptBlobStates,
    [session.externalSessionId]
  );
  return mapDetail({
    session: bounded,

    listItem: mapListItem(
      bounded,
      outboxLookupWithoutPendingRead(options?.readSessionDeadLetterState),
      transcriptVerdicts
    ),
    events,
    truncation,
    wholeRunEventCounts: eventCounts?.get(sessionId),
    tokenEvents,
    transcripts,
    ...(documentArtifactRefsRead
      ? {
          documentArtifactRefs: documentArtifactRefsRead.refs,
          documentArtifactRefsTruncated: documentArtifactRefsRead.truncated,
        }
      : {}),
    ...(branchArtifactId ? { branchArtifactId } : {}),
  });
}

export type DetailProjectionOptions = GetSharedAgentSessionsOptions & {
  resolveLocalTranscripts?: (
    externalSessionId: string
  ) => Promise<TranscriptAvailabilitySummary[] | null>;
};

async function resolveLocalTranscriptSummaries(
  externalSessionId: string,
  resolve:
    | ((
        externalSessionId: string
      ) => Promise<TranscriptAvailabilitySummary[] | null>)
    | undefined
): Promise<TranscriptAvailabilitySummary[] | undefined> {
  if (!resolve) {
    return undefined;
  }
  try {
    const summaries = await resolve(externalSessionId);
    return summaries && summaries.length > 0 ? summaries : undefined;
  } catch {
    return undefined;
  }
}
