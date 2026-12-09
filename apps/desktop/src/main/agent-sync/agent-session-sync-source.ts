import { AGENT_COMPONENT_SYNC_SCHEMA_VERSION as API_AGENT_COMPONENT_SYNC_SCHEMA_VERSION } from "@repo/api/src/types/agent-component-sync-schema-version";
import type {
  AgentSessionSyncMode,
  SyncedComponent,
  TokenEventCostPoint,
} from "@repo/api/src/types/agent-session";
import type { AgentSessionEventsPage } from "@repo/api/src/types/agent-session-events-page";
import type { OutboxStatus } from "../../shared/sync-lane-contract.js";
import type { BranchKeyRow } from "../database/branch-reads.js";
import type { SessionDocumentArtifactRefsRead } from "../database/session-detail-link-reads.js";
import type { SessionEventPageRequest } from "../database/session-event-page-read.js";
import type {
  SessionInvocationTreeRequest,
  SessionInvocationTreeRows,
} from "../database/session-invocation-tree-read.js";
import type {
  SyncBurndownQuery,
  SyncBurndownStoreSample,
} from "../database/sync-burndown-store.js";
import type { SignedInUserIdentity } from "../util/user-identity.js";
import type { ComponentDeadLetterRecord } from "./agent-component-dead-letter-persistence.js";
import type { AgentComponentInvocationSyncSource } from "./agent-component-invocation-sync-service.js";
import type { SessionAttributionResolverCache } from "./agent-session-attribution.js";
import type {
  AgentSessionAnalyticsAggregate,
  AgentSessionCountFilters,
  AgentSessionUsageAggregate,
  AgentSessionUsageAggregateFilters,
  RepositoryScopedSessionIdsOptions,
  SessionListCursorPage,
  SessionListCursorPageRequest,
  SessionListProjectionSource,
  SessionUpdateCursorRow,
  SessionWalkCursorRow,
} from "./agent-session-read-model.js";
import type {
  AgentSessionSyncClass,
  SyncedAgentSession,
} from "./agent-session-sync-contract.js";
import type { ClaudeCodeTelemetrySyncSource } from "./claude-code-telemetry-sync-service.js";
import type { OutboxClearResult } from "./outbox-clear-result.js";
import type { PriorityUploadClaim } from "./priority-upload-claims.js";
import type { PriorityUploadProjection } from "./priority-upload-projection.js";
import type { SessionCompactFilterCapabilities } from "./session-compact-filter-capabilities.js";
import type { SessionLocCostSource } from "./session-loc-cost-source.js";
import type { SyncCursorStateSource } from "./sync-cursor-state-source.js";

export const AGENT_SESSION_SYNC_SOURCE_KIND = "agent_sessions" as const;

/**
 * ISS-6060: payload revision for the session lane's durable cursor, appended to
 * the source key only once a server advertises the monitored-activity carrier.
 *
 * BUMP THIS when a change alters what an ALREADY-IMPORTED session sends ON THIS
 * CARRIER. The keyset cursor walks `sessions.updated_at`, and re-deriving a
 * payload does not touch that column — so an install that already drained the
 * previous revision resumes past every affected row and the change ships dark on
 * precisely the long-lived installs it exists for (the trap
 * `AGENT_COMPONENT_SYNC_PAYLOAD_REVISION` below documents, whitlockk #4295).
 *
 * `monitored_activity_v2` is ISS-6479 (whitlockk, #5106). Re-tiering `url_in_message`
 * refs below commits changed which refs survived the producer's 100-ref cut
 * (removed by ISS-14597) for a link-heavy session, but rewrites no session row — so a URL-heavy session
 * acked under v1 would keep the dropped commit refs, and the branch/PR LOC
 * attribution reading their `linesAdded`/`linesRemoved`/`filesChanged`, missing
 * forever. Changing the key makes `hydratePersistedCursorIfNeeded` find no
 * persisted state and replay retained SQLite evidence once; the lane's upserts
 * are idempotent on their identities, so a replay re-sends rather than duplicates.
 *
 * This lever, NOT `AGENT_SESSION_SYNC_INTEGRITY_VERSION`, is the one a
 * carrier-scoped change bumps: those refs reach the wire only through
 * `monitoredActivityOnlyRefsFromMetadata` under `includeMonitoredSessionActivity`
 * — the same capability that selects this key — so no legacy-key cursor can hold
 * the stranded data, while the integrity stamp matches every `agent_sessions:`
 * key and would re-walk those installs' whole corpus for nothing.
 */
export const AGENT_SESSION_MONITORED_ACTIVITY_PAYLOAD_REVISION =
  "monitored_activity_v2" as const;

export const AGENT_COMPONENT_SYNC_SOURCE_KIND = "agent_components" as const;

export type PersistedSyncState = {
  observedTopUpdatedAt: string | null;
  observedIdsAtTopUpdatedAt: string[];
  deadLetteredIds: string[];

  deadLetterAttempts?: ComponentDeadLetterRecord[];

  deadLetterAttemptsDropped?: number;

  laneGaveUpAt?: string;

  laneStalledSince?: string;
  laneGaveUpReason?: string;
  laneGaveUpSource?: string;
};

export type SyncContractCapabilities = {
  spanExtent: boolean;

  humanTurnTimestamps: boolean;

  agentTurnTimestamps: boolean;

  tokenEventOwner: boolean;
};

export const NO_SYNC_CONTRACT_CAPABILITIES: SyncContractCapabilities = {
  spanExtent: false,
  humanTurnTimestamps: false,
  agentTurnTimestamps: false,
  tokenEventOwner: false,
};

export type AgentSessionOutboxEntry = {
  externalSessionId: string;
  syncClass: AgentSessionSyncClass;
};

export type SessionOutboxEngineState = {
  id: string;
  status?: OutboxStatus;
  attemptCount: number;
  permanentAttemptCount: number;
  deadLetterRecoveryCount: number;

  ackOmittedCycleCount?: number;
  nextAttemptAt: string | null;
  lastError: string | null;

  laneStalledSince: string | null;
};

export function buildAgentSessionSyncSourceKey(
  computeTargetId: string,
  includeMonitoredSessionActivity = false
): string {
  return includeMonitoredSessionActivity
    ? `${AGENT_SESSION_SYNC_SOURCE_KIND}:${AGENT_SESSION_MONITORED_ACTIVITY_PAYLOAD_REVISION}:${computeTargetId}`
    : `${AGENT_SESSION_SYNC_SOURCE_KIND}:${computeTargetId}`;
}

export function splitAgentSessionSyncSourceKey(
  sourceKey: string
): { lanePrefix: string; computeTargetId: string } | null {
  if (!sourceKey.startsWith(`${AGENT_SESSION_SYNC_SOURCE_KIND}:`)) {
    return null;
  }
  const lastSeparator = sourceKey.lastIndexOf(":");
  const computeTargetId = sourceKey.slice(lastSeparator + 1);
  if (computeTargetId.length === 0) {
    return null;
  }
  return { lanePrefix: sourceKey.slice(0, lastSeparator), computeTargetId };
}

export type AgentSessionOutboxAdoption = {
  adoptedIds: string[];

  declined: number;

  skippedAlreadyLive: number;
  retiredSourceKeys: number;

  parkedRows: number;
};

export const AGENT_COMPONENT_SYNC_PAYLOAD_REVISION = "v4" as const;

export function buildAgentComponentSyncSourceKey(
  computeTargetId: string
): string {
  return `${AGENT_COMPONENT_SYNC_SOURCE_KIND}:${AGENT_COMPONENT_SYNC_PAYLOAD_REVISION}:${computeTargetId}`;
}

export type DesktopAgentComponentsPayload = {
  schemaVersion: typeof AGENT_COMPONENT_SYNC_SCHEMA_VERSION;
  batchId: string;
  syncMode: AgentSessionSyncMode;
  componentCount: number;
  components: SyncedComponent[];
};

export const AGENT_COMPONENT_SYNC_SCHEMA_VERSION =
  API_AGENT_COMPONENT_SYNC_SCHEMA_VERSION;

export const AGENT_COMPONENT_BATCH_SIZE = 200 as const;

export function parsePersistedObservedIds(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((entry): entry is string => typeof entry === "string");
}

export type AgentSessionSyncSource =
  Partial<AgentComponentInvocationSyncSource> &
    Partial<ClaudeCodeTelemetrySyncSource> &
    Partial<SessionLocCostSource> &
    Partial<SessionListProjectionSource> &
    SyncCursorStateSource & {
      readSessionCompactFilterCapabilities?():
        | SessionCompactFilterCapabilities
        | Promise<SessionCompactFilterCapabilities>;

      resolveComponentSessionIds?(slug: string): Promise<readonly string[]>;
      listAllSessionCursorRows():
        | SessionWalkCursorRow[]
        | Promise<SessionWalkCursorRow[]>;

      listRepositoryScopedSessionIds?(
        repositories: readonly string[],
        cache: SessionAttributionResolverCache,
        options?: RepositoryScopedSessionIdsOptions
      ): string[] | Promise<string[]>;

      listSessionCursorPage?(
        request: SessionListCursorPageRequest
      ): SessionListCursorPage | Promise<SessionListCursorPage>;

      listTopSessionCursorRows?():
        | SessionWalkCursorRow[]
        | Promise<SessionWalkCursorRow[]>;

      listUpdatedSessionCursorRows(
        sinceUpdatedAt: string,
        observedTopIds: readonly string[]
      ): SessionUpdateCursorRow[] | Promise<SessionUpdateCursorRow[]>;
      loadSyncedSessions(
        ids: string[],
        cache: SessionAttributionResolverCache,
        options?: SyncedSessionLoadOptions
      ): SyncedAgentSession[] | Promise<SyncedAgentSession[]>;

      findExistingSessionIds?(ids: string[]): string[] | Promise<string[]>;

      loadSessionEventCounts?(
        ids: string[]
      ):
        | Map<string, SessionEventCounts>
        | Promise<Map<string, SessionEventCounts>>;

      findLocallyOversizedSessions?(
        ids: string[],
        maxBytes: number
      ): LocallyOversizedSessionRow[] | Promise<LocallyOversizedSessionRow[]>;

      loadUsageSessions?(
        ids: string[]
      ): SyncedAgentSession[] | Promise<SyncedAgentSession[]>;

      aggregateUsage?(
        filters: AgentSessionUsageAggregateFilters
      ): AgentSessionUsageAggregate | Promise<AgentSessionUsageAggregate>;

      countSessions?(
        filters: AgentSessionCountFilters
      ): number | Promise<number>;

      aggregateAnalytics?(
        filters: AgentSessionUsageAggregateFilters,
        cache: SessionAttributionResolverCache
      ):
        | AgentSessionAnalyticsAggregate
        | Promise<AgentSessionAnalyticsAggregate>;

      enqueueOutboxEntries?(
        sourceKey: string,
        entries: AgentSessionOutboxEntry[]
      ): void | Promise<void>;

      clearOutboxEntries?(
        sourceKey: string,
        ids: string[]
      ): OutboxClearResult | undefined | Promise<OutboxClearResult | undefined>;

      adoptOutboxRowsFromRetiredComputeTargets?(
        sourceKey: string,
        identity: SignedInUserIdentity,
        environmentKey: string | null
      ): Promise<AgentSessionOutboxAdoption>;

      markOutboxDeadLettered?(
        sourceKey: string,
        id: string,
        reason: string,
        attemptCount?: number,
        permanentAttemptCount?: number | null,
        deadLetterRecoveryCount?: number | null
      ): void | Promise<void>;

      reEnqueueRecoveredDeadLetter?(
        sourceKey: string,
        id: string
      ): boolean | Promise<boolean>;

      markOutboxWithheld?(
        sourceKey: string,
        ids: string[]
      ): void | Promise<void>;

      rePendWithheldOutbox?(
        sourceKey: string,
        ids: string[]
      ): void | Promise<void>;

      recordActivityTilingDebt?(sessionIds: string[]): void | Promise<void>;
      settleActivityTilingDebt?(sessionIds: string[]): void | Promise<void>;

      settlePriorityUploads?(
        claims: PriorityUploadClaim[]
      ): void | Promise<void>;
      requeueOwedActivityTilings?(): number | Promise<number>;

      reconcileOperationEvidenceReplay?(
        sourceKey: string,
        identity: SignedInUserIdentity,
        paging: boolean,
        unboundedPaging?: boolean
      ): Promise<void>;

      recordOutboxRetry?(
        sourceKey: string,
        id: string,
        attemptCount: number,
        nextAttemptAt: string,
        reason: string,
        laneStalledSince: string | null,
        permanentAttemptCount?: number | null
      ): void | Promise<void>;

      clearOutboxLaneStall?(
        sourceKey: string,
        ids: string[]
      ): void | Promise<void>;

      loadPendingOutboxIds?(sourceKey: string): string[] | Promise<string[]>;

      loadPendingSessionOutboxEngineState?(
        sourceKey: string
      ): SessionOutboxEngineState[] | Promise<SessionOutboxEngineState[]>;

      loadPendingOutboxRetryState?(
        sourceKey: string
      ): SessionOutboxEngineState[] | Promise<SessionOutboxEngineState[]>;
      loadSessionTokenEvents?(
        sessionId: string
      ): TokenEventCostPoint[] | Promise<TokenEventCostPoint[]>;

      loadSessionBranchLinkKeys?(
        sessionId: string
      ): SessionBranchLinkKey[] | Promise<SessionBranchLinkKey[]>;
      /**
       * ISS-5617: ONE session's `closedloop_artifact` refs, read on their own.
       *
       * Folding the detail's "Linked artifacts" row from the sync payload's
       * refs, which the producer cut to 100 until ISS-14597, made the row state a
       * total it could not back (60 document refs rendered as "+44" instead of
       * "+54"). Read here instead, so `linkedArtifactsTotal` is only ever stated
       * over a complete served list.
       *
       * Called once per detail open, for the ONE session being opened.
       * Clone-safe (a string in, a plain object of plain refs and a boolean out)
       * so it forwards across the db-host proxy.
       *
       * Optional so fake/older sources keep their current shape — a source without
       * it leaves the fold on the synced `artifactRefs` and OMITS
       * `linkedArtifactsTotal`, which is the pre-ISS-5617 degradation (the shared
       * pane falls back to `linkedArtifacts.length`).
       *
       * ISS-9863: the read probes one row past its scan ceiling and reports
       * `truncated` when the store held more, so the detail can serve the ceiling's
       * worth of refs and still withhold the total instead of stating a prefix.
       */
      loadSessionDocumentArtifactRefs?(
        sessionId: string
      ):
        | SessionDocumentArtifactRefsRead
        | Promise<SessionDocumentArtifactRefsRead>;
      /**
       * ISS-9857: one keyset page of a session's raw events STRICTLY AFTER the
       * `(createdAt, externalEventId)` position in `input.after` — absent, from
       * the first row — in the same `created_at ASC, id ASC` order the detail
       * prefix is served in, bounded by `LIMIT input.limit + 1` in SQL. The
       * desktop twin of `GET /agent-sessions/[id]/events`: it is how a client
       * reaches event 10,001 once the detail reported `eventsTruncated`.
       *
       * Called once per page of the renderer's walk, for the ONE session on
       * display.
       * Clone-safe (a plain request in, a plain page of plain rows out) so it
       * forwards across the db-host proxy.
       *
       * Optional so fake/older sources keep their current shape — a source
       * without it answers `null` at the IPC layer, which the renderer's local
       * source reads as not-found and the transcript panel as "no continuation":
       * the end-of-read note stays, exactly as before ISS-9857.
       */
      loadSessionEventPage?(
        input: SessionEventPageRequest
      ): AgentSessionEventsPage | null | Promise<AgentSessionEventsPage | null>;

      loadSessionInvocationTree?(
        input: SessionInvocationTreeRequest
      ):
        | SessionInvocationTreeRows
        | null
        | Promise<SessionInvocationTreeRows | null>;

      listComponentCursorRows?(
        sinceTs: string,
        sinceId: string,
        limit: number
      ): AgentComponentCursorRow[] | Promise<AgentComponentCursorRow[]>;
      /**
       * ISS-11446: rows whose present `last_seen_at` ranks to the keyset floor,
       * paged by `id > afterId`, read regardless of the lane's cursor so a row
       * that became unreadable behind it is still found. Optional so fake test
       * sources and older db hosts without it behave like today.
       */
      listUnreadableComponentCursorRows?(
        afterId: string,
        limit: number
      ): AgentComponentUnreadableRow[] | Promise<AgentComponentUnreadableRow[]>;

      loadComponentRows?(
        ids: string[]
      ): SyncedComponent[] | Promise<SyncedComponent[]>;

      readSyncBurndown?(
        query: SyncBurndownQuery
      ): Promise<SyncBurndownStoreSample>;
      close?: () => void | Promise<void>;
    };

export type AgentComponentCursorRow = {
  id: string;
  last_seen_at: string | null;

  uninstalled_at?: string | null;

  cursor_key?: string;
};

/**
 * ISS-11446: a row the unreadable-row sweep reads. `content_hash` is optional so
 * an older db host that does not select it still sweeps, keyed on the rest.
 */
export type AgentComponentUnreadableRow = AgentComponentCursorRow & {
  content_hash?: string | null;
};

export type SyncedSessionLoadOptions = {
  readOnly?: boolean;
  omitEventData?: boolean;
  includeComponentUsage?: boolean;

  includeMonitoredSessionActivity?: boolean;
  eventRowCap?: number;
  omitTokenEventCostColumns?: boolean;
  omitPreviewStrippedMetadata?: boolean;

  priorityProjection?: PriorityUploadProjection;
};

export type SessionEventCounts = {
  toolUseCount: number;
  errorCount: number;
};

export type SessionBranchLinkKey = BranchKeyRow;

export type LocallyOversizedSessionRow = {
  id: string;
  payloadBytes: number;
};
