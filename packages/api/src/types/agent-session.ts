import { z } from "zod";
import type { ActivityBucket } from "./activity-bucket";
import type { SyncedAgentSessionChunkMeta as SessionSyncChunkMeta } from "./agent-session-chunk-meta.ts";
import type { AgentSessionCloudSyncState } from "./agent-session-cloud-sync-state-constants.js";
import type { AgentSessionUsageCostFields } from "./agent-session-cost-split";
import type {
  AgentSessionModelFacetOption,
  AgentSessionProjectFacetOption,
} from "./agent-session-facet-options";
import type { AgentSessionListPageInfo } from "./agent-session-list-contract.js";
import type { AgentSessionOrigin } from "./agent-session-origin.ts";
import type { AcceptedAgentSessionSyncSchemaVersion } from "./agent-session-sync-schema-version.ts";
import type { ToolCallDetailState } from "./agent-session-tool-call.js";
import type {
  AgentSessionAgentRosterIncompleteness,
  AgentSessionAgentTypeBreakdown,
  AgentSessionProjectBreakdown,
  AgentSessionRepositoryBreakdown,
  AgentSessionToolBreakdown,
  AgentSessionUsageByBranch,
  AgentSessionUsageByPr,
} from "./agent-session-usage-breakdown";
import type { AgentSessionUsageComparison } from "./agent-session-usage-comparison";
import type { JsonObject, JsonValue, Priority } from "./common.js";
import type { CustomFieldValueDetail } from "./custom-field.js";
import type { DataSyncLevel } from "./data-sync-level.js";
import type { TranscriptAvailabilitySummary } from "./desktop-transcripts.js";
import { DesktopWriteLaneRejectReason } from "./desktop-write-lane.ts";
import type { DocumentType } from "./document.js";
import type { LocPerDollarCoverage } from "./loc-per-dollar-coverage.js";
import type { SessionOperationEvidence } from "./operation-claims.ts";
import type { ReadSource } from "./read-source.js";
import type {
  SessionActivityMetricsRead,
  SyncedSessionActivityMetrics,
  TranscriptArchiveProgress,
} from "./session-activity-metrics";
import type {
  SyncedArtifactRef,
  SyncedSessionPrRef,
} from "./session-artifact-link.js";
import type { SyncedSessionDefinitionWrites } from "./session-definition-writes.js";
import type { SessionEvidenceCoverage } from "./session-evidence-coverage-constants.js";
import type { SessionOwnerBasis } from "./session-owner-basis.ts";
import type {
  PhaseIterations,
  PhaseLoopback,
  SessionMarker,
  SessionPhase,
  SessionSpan,
  SessionThrottle,
} from "./session-trace-shape.ts";
import type { TurnItem } from "./session-transcript-turn.ts";
import type { SessionUntrackedRepositoryTarget } from "./session-untracked-repository.ts";
import type { SyncedComponentVariantsEnvelope } from "./synced-component-content.js";
import type {
  ArtifactTagAvailability,
  ArtifactTagPermissions,
  TagSummary,
} from "./tag.js";
import type { TokenEventProvenanceFields } from "./token-cost-provenance.js";
import type { TranscriptDisposition } from "./transcript-disposition-constants.js";
import type { TranscriptSkipReason } from "./transcript-skip-reason-constants.js";
import type { TranscriptTurnIdentity } from "./transcript-turn-identity.ts";
import type { BasicUser } from "./user.js";

export const SYNCED_COMPONENT_IDENTITY_MAX_CHARS = 512;

export const MAX_SYNCED_COMPONENT_USAGE = 500 as const;

export type ComponentResolvedState =
  | "resolved"
  | "unresolved"
  | "inaccessible"
  | "missing";

export type SyncedComponent = SyncedComponentVariantsEnvelope & {
  externalId: string;
  componentKind: string;
  harness?: string | null;
  name?: string | null;
  componentKey?: string | null;
  version?: string | null;
  description?: string | null;

  content?: string | null;

  contentHash?: string | null;

  contentFirstSeenAt?: string | null;

  usageScopeHash?: string;

  resolvedState?: ComponentResolvedState | null;
  sourceUrl?: string | null;
  installPath?: string | null;
  packId?: string | null;
  scope?: string | null;
  projectPath?: string | null;
  metadata?: JsonObject | null;
  firstSeenAt?: string | null;
  lastSeenAt?: string | null;
  uninstalledAt?: string | null;

  definitionHash?: string | null;

  normalizerContractVersion?: number | null;

  accessState?: "accessible" | "inaccessible" | null;

  scannedAt?: string | null;
};

export type SyncedComponentUsage = {
  componentKind: string;
  componentKey: string;
  externalComponentId?: string | null;
  harness?: string | null;
  invocations: number;
  errorCount: number;
  firstInvokedAt?: string | null;
  lastInvokedAt?: string | null;

  gitBranch?: string | null;

  isFirstAttributedSkill?: boolean;

  componentVersionHash?: string | null;
};

export const ACTIVE_RUNS_FEATURE_FLAG_KEY = "emergent" as const;

export const AGENT_SESSION_SYNC_SCHEMA_VERSION = 2 as const;

export const SyncPayloadEncoding = {
  Identity: "identity",
  Gzip: "gzip",
} as const;
export type SyncPayloadEncoding =
  (typeof SyncPayloadEncoding)[keyof typeof SyncPayloadEncoding];

export const SYNC_CONTENT_ENCODING_HEADER = "Content-Encoding" as const;

export const AgentSessionSyncMode = {
  Backfill: "backfill",
  Incremental: "incremental",
} as const;
export type AgentSessionSyncMode =
  (typeof AgentSessionSyncMode)[keyof typeof AgentSessionSyncMode];

export const DesktopAgentSessionsAckReason = {
  FeatureDisabled: "feature_disabled",
  IngestionFailed: "ingestion_failed",
  RateLimited: "rate_limited",
  ValidationFailed: "validation_failed",
} as const;
export type DesktopAgentSessionsAckReason =
  (typeof DesktopAgentSessionsAckReason)[keyof typeof DesktopAgentSessionsAckReason];

export type DesktopAgentSessionsAck =
  | {
      accepted: true;

      acceptedSessionIds?: string[];
    }
  | { accepted: false; reason: DesktopAgentSessionsAckReason; detail?: string };

export type DesktopAgentSessionsSyncResponse = {
  synced: true;
  acceptedSessionIds?: string[];
};

const desktopAgentSessionsSyncResponseShape = {
  synced: z.literal(true),
  acceptedSessionIds: z.array(z.string()).optional(),
} satisfies Record<keyof DesktopAgentSessionsSyncResponse, z.ZodTypeAny>;

export const desktopAgentSessionsSyncResponseValidator = z
  .object(desktopAgentSessionsSyncResponseShape)
  .strict();

export const DesktopAgentSessionsSyncErrorCode = {
  FeatureDisabled: DesktopWriteLaneRejectReason.FeatureDisabled,
  IngestionFailed: DesktopWriteLaneRejectReason.IngestionFailed,
  InternalError: DesktopWriteLaneRejectReason.InternalError,
  RateLimited: DesktopWriteLaneRejectReason.RateLimited,
  TargetNotOwned: DesktopWriteLaneRejectReason.TargetNotOwned,
  ValidationFailed: DesktopWriteLaneRejectReason.ValidationFailed,
} as const;
export type DesktopAgentSessionsSyncErrorCode =
  (typeof DesktopAgentSessionsSyncErrorCode)[keyof typeof DesktopAgentSessionsSyncErrorCode];

export type SyncedAgentSessionAttribution = {
  repositoryFullName?: string | null;
  worktreePath?: string | null;
  /**
   * @deprecated ISS-13749: retired with the Loop launch-metadata file. Desktop
   * builds older than ISS-13749 may still send it; the API accepts and ignores
   * it, and no response carries it.
   */
  sourceArtifactId?: string | null;
  sourceLoopId?: string | null;
  /** @deprecated ISS-13749: retired with `sourceArtifactId`, same handling. */
  baseBranch?: string | null;
};

export type SyncedAgentSessionAgent = {
  id?: string;
  externalAgentId: string;
  name: string;
  type: string;
  subagentType?: string | null;
  status: string;

  task?: string | null;
  currentTool?: string | null;
  startedAt?: string | null;
  updatedAt?: string | null;
  endedAt?: string | null;
  awaitingInputSince?: string | null;
  parentExternalAgentId?: string | null;
  metadata?: JsonObject | null;
};

export type SyncedAgentSessionEvent = {
  externalEventId: string;

  providerToolUseId?: string | null;
  agentExternalId?: string | null;
  eventType: string;
  toolName?: string | null;

  summary?: string | null;
  data?: JsonValue;
  createdAt: string;
};

export type SyncedAgentSessionTokenUsage = {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;

  cacheWrite5mTokens?: number | null;
  cacheWrite1hTokens?: number | null;
  estimatedCostUsd?: number;
};

export type SyncedAgentSessionTokenEvent = TokenEventProvenanceFields & {
  externalEventId: string;
  agentExternalId?: string | null;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCostUsd?: number;

  createdAt: string;
};

export type SyncedAgentSessionAnalytics = {
  startedAt?: string | null;
  startedDay?: string | null;
  status?: string | null;
  harness?: string | null;
  isHuman: boolean;
  humanTurns: number;
  agentTurns: number;
  eventCount: number;
  toolInvocations: number;
  errorEvents: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;

  estimatedCostUsd?: number | null;
  runtimeMs?: number | null;
  updatedAt?: string | null;
};

export type TokenEventCostPoint = {
  tMs: number;
  costUsd: number;

  agentExternalId?: string | null;
};

export type SyncedAgentSessionChunkMeta = SessionSyncChunkMeta;

export type SyncedAgentSession = SyncedSessionDefinitionWrites & {
  externalSessionId: string;
  name?: string | null;

  nameOverride?: string | null;

  priority?: Priority | null;

  createdAt?: string;
  status: string;

  billingMode?: string | null;
  harness?: string | null;
  cwd?: string | null;
  model?: string | null;
  startedAt: string;
  updatedAt: string;

  lastActivityAt?: string | null;
  endedAt?: string | null;
  awaitingInputSince?: string | null;

  endsWithError?: boolean | null;
  metadata?: JsonObject | null;
  attribution?: SyncedAgentSessionAttribution | null;

  deviceTimeZone?: string | null;

  ownerBasis?: SessionOwnerBasis;

  branch?: string | null;
  prs?: SessionPR[] | null;
  wallClock?: string | null;
  activeAgent?: string | null;
  waitingUser?: string | null;
  linesAdded?: number | null;
  linesRemoved?: number | null;
  filesChanged?: number | null;
  gitDiffStats?: {
    linesAdded: number;
    linesRemoved: number;
    filesChanged: number;
    source: string;
  } | null;
  branchDiffStats?: {
    linesAdded: number;
    linesRemoved: number;
    filesChanged: number;
    source: string;
  } | null;
  turns?: number | null;
  steeringEpisodes?: number | null;
  autonomy?: number | null;
  activityBuckets?: ActivityBucket[] | null;

  activitySegmentRows?: SyncedActivitySegmentRow[] | null;
  /**
   * FEA-3779: `true` when the desktop truncated the session's raw activity tiling
   * before sync — it exceeded the row cap ({@link MAX_SYNCED_ACTIVITY_SEGMENTS})
   * or the serialized-byte budget ({@link MAX_SYNCED_ACTIVITY_SEGMENT_BYTES}) — so
   * `activitySegmentRows` carries an intentionally partial (start-ordered) prefix.
   *
   * LEGACY: no current desktop build emits it. ISS-4578 replaced cap-truncation
   * with chunking across sync parts, and a tiling past the db-host load ceiling is
   * now OMITTED whole rather than shipped as a prefix, so no current PRODUCER cuts
   * a tiling to a prefix (`apps/desktop/test/sync-source-activity-segments.test.ts`
   * pins both). It stays on the contract because version-skewed FEA-3779..ISS-4578
   * builds still send it.
   *
   * That is a claim about the producer only — it does NOT mean stored cloud state
   * is always whole. A chunked tiling lands over SEPARATE TRANSACTIONS
   * (`persistSessionActivitySegments`): chunk 0 replaces the stored tiling with its
   * slice and later chunks append. Between chunk 0 and the tail — and permanently
   * if the tail never arrives, because retries are exhausted or the desktop
   * quits — the stored tiling is a genuine partial prefix, and no read flags
   * it. An in-progress or abandoned sequence is the one
   * way partial cloud state still happens; setting this field would not describe
   * it, since no producer can know mid-sequence that its tail will not land.
   *
   * OMISSION IS NOT A NEGATIVE — absence does not mean the tiling is complete.
   * Before FEA-3779 the assembly cap was a hardcoded 500 rows that truncated
   * SILENTLY, emitting no signal at all, so those payloads and the partial tilings
   * they stored are indistinguishable on the wire from whole ones. That is the same
   * absent-optional-read-as-assertion shape ISS-7265 corrected on
   * {@link SyncedAgentSession.activitySegmentRowsStripped} below.
   *
   * The cloud ingest schema VALIDATES it
   * (`apps/api/lib/desktop-agent-sessions-schema`) and nothing consumes it: no
   * column persists it and no read projection forwards it. The identically named
   * field on {@link AgentSessionDetail} is not this value relayed.
   */
  activitySegmentRowsTruncated?: boolean | null;

  activityMetrics?: SyncedSessionActivityMetrics | null;

  activitySegmentRowsStripped?: boolean | null;
  /**
   * ISS-9859: marks the PR-list parts of a chunk sequence that paginates a
   * session's `prRefs` and `prs`. The desktop sends it only after the server
   * advertised `agentSessionSyncPrRefChunking`.
   *
   * - `false`: PAGE 0, the first PR-list part. A whole-set replace for both the
   *   stored PR links and the `pullRequests` blob, and the one retraction the
   *   sequence gets. The cloud admits it even when it ties the stored
   *   `updatedAt`, which page 0 always does because base parts land first.
   * - `true`: a later page. The cloud merges it into the stored links and
   *   appends its `prs` to the stored blob.
   * - absent: a base part, or a whole-set payload.
   *
   * Either value is honored only on a valid chunk position, `true` only past
   * index 0; any other payload is a whole set under the ordinary rules.
   */
  prRefsPaginated?: boolean | null;
  artifactRefsPaginated?: boolean | null; // ISS-14597: `false` is page 0 of paged `artifactRefs` (replaces); `true` adds.

  metadataWithheldKeys?: string[] | null;
  span?: SessionSpan | null;
  markers?: SessionMarker[] | null;
  throttles?: SessionThrottle[] | null;
  tracePhaseSources?: SessionTracePhaseSource[] | null;
  throttleSources?: SessionTraceThrottleSource[] | null;
  correctionSources?: SessionTraceCorrectionSource[] | null;
  phases?: SessionPhase[] | null;
  phaseIterations?: PhaseIterations | null;
  phaseLoopbacks?: PhaseLoopback[] | null;

  frustrationRaw?: number | null;
  frustrationScoreVersion?: number | null;

  authoritativeCostUsd?: number;
  dataRevision?: number | null;

  chunk?: SyncedAgentSessionChunkMeta | null;
  artifactRefs?: SyncedArtifactRef[];
  prRefs?: SyncedSessionPrRef[];

  operationEvidence?: SessionOperationEvidence;

  operationEvidenceContinuation?: SessionOperationEvidence;
  agents: SyncedAgentSessionAgent[];
  events: SyncedAgentSessionEvent[];
  tokenUsageByModel: SyncedAgentSessionTokenUsage[];

  tokenEvents?: SyncedAgentSessionTokenEvent[];

  sessionAnalytics?: SyncedAgentSessionAnalytics | null;

  components?: SyncedComponentUsage[];
};

export type DesktopAgentSessionsPayload = {
  schemaVersion: AcceptedAgentSessionSyncSchemaVersion;
  batchId: string;
  syncMode: AgentSessionSyncMode;
  sessionCount: number;
  sessions: SyncedAgentSession[];

  encoding?: SyncPayloadEncoding;

  wantsAcceptedSessionIds?: boolean;

  dataSyncLevel?: DataSyncLevel;
};

export type AgentSessionHarnessBreakdown = {
  harness: string;
  sessionCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCost: number;
};

export type AgentSessionUsageByUser = {
  userId: string;
  userName: string;
  userEmail: string;
  userAvatarUrl: string | null;
  sessionCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCost: number;
};

export type AgentSessionUsageByModel = {
  model: string;
  sessionCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCost: number;
};

export type AgentSessionLastSyncTarget = {
  computeTargetId: string;
  machineName: string;
  isOnline: boolean;
  lastSeenAt: Date;

  lastAgentSessionSyncAt: Date | null;

  lastAgentSessionSyncAttemptAt?: Date | null;
  owner: BasicUser;
};

export type AgentSessionProjectSummary = {
  id: string;
  name: string;
  slug: string | null;
};

export type AgentSessionComputeTargetSummary = {
  id: string;
  machineName: string;
  isOnline: boolean;
  lastSeenAt: Date;

  lastAgentSessionSyncAt?: Date | null;

  lastAgentSessionSyncAttemptAt?: Date | null;
};

export type AgentSessionSourceArtifactSummary = {
  id: string;
  name: string;
  slug: string | null;
  documentType: DocumentType | null;
};

export type SessionLinkedArtifact = {
  id: string;

  slug: string | null;

  name: string | null;

  documentType: DocumentType | null;

  role: string | null;
};

export const SessionPrLifecycleStatus = {
  Merged: "merged",
  Closed: "closed",
  Open: "open",
  Unknown: "unknown",
} as const;
export type SessionPrLifecycleStatus =
  (typeof SessionPrLifecycleStatus)[keyof typeof SessionPrLifecycleStatus];

export type SessionPR = {
  num: number | string;
  title: string;
  status: string;
};

export type SessionTimelineEvent = {
  t: string;
  tMs?: number;
  kind:
    | "tool"
    | "edit"
    | "mcp"
    | "slash"
    | "result"
    | "event"
    | "human"
    | "say";
  who?: string;
  title?: string;
  detail?: string;
  err?: boolean | string;
  git?: boolean;
  tl?: number;

  model?: string | null;

  isThinking?: boolean;

  isBoundary?: boolean;

  isTurnDuration?: boolean;

  toolInput?: string;
  toolInputTruncated?: boolean;
  toolOutput?: string;
  toolOutputTruncated?: boolean;

  toolDurationMs?: number;

  toolStatus?: string;

  transcriptIdentity?: TranscriptTurnIdentity;

  toolCallId?: string;

  toolDetailState?: ToolCallDetailState;
};

export type { ActivityBucket } from "./activity-bucket";

export type { TranscriptTurnIdentity } from "./transcript-turn-identity.ts";

export type ActivitySegment = {
  key: string;

  label: string;

  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;

  costUsd: number;

  durationMs: number;

  confidence: number | null;

  source: SessionTracePhaseSourceType | null;

  isUnclassified?: boolean;
};

/**
 * FEA-3568 / FEA-3779: max raw activity-segment rows accepted per session in ONE
 * sync PAYLOAD. It is a PER-CHUNK wire bound, not a per-session ceiling.
 *
 * This is a single SSOT constant, deliberately NOT an env knob: it bounds both
 * the desktop's per-chunk row ceiling AND the cloud ingest Zod `.max(...)`, so
 * cloud and desktop MUST agree on the exact value. An env-derived bound could
 * desync the two sides — the cloud would then reject payloads the desktop
 * considered valid (or vice versa). Tune it here, in one place, and both
 * surfaces move together.
 *
 * ISS-4578: a tiling past this bound is no longer TRUNCATED to fit. The desktop
 * paginates it across sync parts (`chunkOversizedSession` passes this value as
 * `appendPaginatedChunks`'s per-chunk row ceiling, so every emitted chunk stays
 * acceptable to the route), and the cloud merges the parts additively, so a
 * session's stored tiling routinely holds many more rows than this. Exceeding
 * this value is therefore NOT a data-loss point and does NOT raise
 * {@link SyncedAgentSession.activitySegmentRowsTruncated} — read that field's doc
 * before assuming otherwise; no current desktop build emits it at all.
 *
 * FEA-3779: raised from the original 500, which WAS a truncation point — a wild
 * session was observed with 1051 segments (>2x the cap), so ~half its activity
 * tiling was silently truncated and the cloud stored a partial tiling. That
 * history is why the value is set well above the observed p95/p99 rather than at
 * a bare round number: a chunk boundary is cheap, but a tiling whose every chunk
 * is mostly overhead is not.
 */
export const MAX_SYNCED_ACTIVITY_SEGMENTS = 5000;

export const MAX_SUPPORTED_DATA_REVISION = 10_000 as const;

export const LEGACY_SESSION_SYNC_CHUNK_BUDGET = 100 as const;
export const MAX_SYNCED_ACTIVITY_SEGMENT_BYTES = 131_072;

export type SyncedActivitySegmentRow = {
  phase: string;

  startMs: number;

  endMs: number;

  confidence: number;

  evidenceLayers: string[];

  version: number;

  workItemRef?: string | null;

  subagentId?: string | null;
};

export const SessionTracePhaseSourceType = {
  LoopPerf: "loop_perf",
  Explicit: "explicit",
} as const;
export type SessionTracePhaseSourceType =
  (typeof SessionTracePhaseSourceType)[keyof typeof SessionTracePhaseSourceType];

export type SessionTracePhaseSource = {
  sourceType: SessionTracePhaseSourceType;
  phaseKey: string;
  label?: string | null;
  startedAt: string;
  endedAt?: string | null;
};

export const SessionTraceThrottleSourceType = {
  ProviderRateLimit: "provider_rate_limit",
  UsageLimit: "usage_limit",
  ApiError: "api_error",
  TokenSnapshot: "token_snapshot",
} as const;
export type SessionTraceThrottleSourceType =
  (typeof SessionTraceThrottleSourceType)[keyof typeof SessionTraceThrottleSourceType];

export type SessionTraceThrottleSource = {
  sourceType: SessionTraceThrottleSourceType;
  provider: string;
  observedAt: string;
  limitKind?: string | null;
  statusCode?: number | null;
  errorCode?: string | null;
  resetAt?: string | null;
  retryAfterSeconds?: number | null;
};

export const SessionTraceCorrectionSourceKind = {
  ManualRegression: "manual_regression",
  ReviewChangeRequest: "review_change_request",
  ApprovalDenied: "approval_denied",
  NegativeFeedback: "negative_feedback",
  ExplicitCorrection: "explicit_correction",
} as const;
export type SessionTraceCorrectionSourceKind =
  (typeof SessionTraceCorrectionSourceKind)[keyof typeof SessionTraceCorrectionSourceKind];

export type SessionTraceCorrectionSource = {
  kind: SessionTraceCorrectionSourceKind;
  observedAt: string;
  label?: string | null;
  sourceType?: string | null;
};

export type {
  PhaseIterations,
  PhaseLoopback,
  SessionMarker,
  SessionPhase,
  SessionSpan,
  SessionThrottle,
} from "./session-trace-shape.ts";

export type {
  SubagentBodyLine,
  TurnActor,
  TurnItem,
} from "./session-transcript-turn.ts";

/**
 * @deprecated Compatibility type for stale clients that may still import the
 * removed Session Trace state-action endpoint response.
 */
export type AgentSessionStateUpdateResponse = {
  state: string;
};

export type AgentSessionListItem = {
  id: string;

  slug: string | null;
  externalSessionId: string;
  name: string | null;

  rawStatus?: string | null;
  status: string;

  priority?: Priority | null;

  assignee?: BasicUser | null;
  createdAt?: string;
  createdBy?: BasicUser | null;
  dueDate?: string | null;
  origin?: AgentSessionOrigin;
  harness: string;
  cwd: string | null;
  repositoryFullName: string | null;
  repo?: string | null;
  worktreePath: string | null;
  model: string | null;
  primaryModel?: string | null;

  models?: string[];
  branch?: string | null;

  branchArtifactId?: string | null;
  prs?: SessionPR[];
  prsMerged?: number;

  linkedArtifacts?: SessionLinkedArtifact[];

  linkedArtifactsTotal?: number | null;

  commentCount?: number;

  customFields?: CustomFieldValueDetail[];

  tags?: TagSummary[];

  tagAvailability?: ArtifactTagAvailability;

  tagPermissions?: ArtifactTagPermissions;
  cost?: string | null;
  wallClock?: string | null;
  activeAgent?: string | null;
  waitingUser?: string | null;
  linesAdded?: number | null;
  linesRemoved?: number | null;
  filesChanged?: number | null;
  gitDiffStats?: {
    linesAdded: number;
    linesRemoved: number;
    filesChanged: number;
    source: string;
  } | null;
  branchDiffStats?: {
    linesAdded: number;
    linesRemoved: number;
    filesChanged: number;
    source: string;
  } | null;
  /**
   * FEA-4250 / FEA-4378 / ISS-4667: per-session KLOC (thousand lines of code
   * changed, a VOLUME figure) and LOC/$ cost-efficiency, projected server-side so
   * every consumer of the read contract (web, desktop renderer, raw API clients)
   * sees the same value instead of re-deriving it locally.
   *
   * ISS-9964 / ISS-9980 (RULED 2026-09-11): the numerator is
   * `mergedAuthoredPrLinesChanged` and NOTHING ELSE — the lines this session
   * actually landed, through the shared `locPerDollarNumeratorLines`
   * (`@repo/api/src/utils/loc-per-dollar`). The earlier
   * `max(localWorkingTreeDiff, branchDiffLines, mergedAuthoredPrLinesChanged)`
   * rungs are RETIRED: a local working tree and an unmerged branch diff both
   * measure work in progress, and mixing them into a delivered-code rate is what
   * let a session's LOC/$ move because a branch was pushed. Branches LOC/$
   * counts lines pushed to origin (ISS-9958); that difference is INTENTIONAL —
   * the two surfaces measure different things on purpose. The `@deprecated`
   * `authoredPrLinesChanged` is a compatibility field, not a term of this
   * numerator: a session carrying only that key is NOT KNOWABLE, because it
   * predates the merge gate and cannot answer the merged question.
   *
   * `kloc = numerator / 1000`;
   * `locPerDollar = numerator / estimatedCost` — ISS-4667: raw LINES per dollar,
   * NO divide-by-1000 and never inverted, so the ratio reconciles directly with
   * the same panel's "Lines changed" and "Cost". Consumers MUST NOT reimplement
   * the old `(linesAdded + linesRemoved)`-only formula.
   *
   * The two fields differ on a numerator of ZERO, deliberately:
   *   - `locPerDollar` DIVIDES it. A numerator that is known and zero is a fact
   *     about the population — "this session merged nothing, and you spent $X" —
   *     so it is a real `0`. It is `null` only when the numerator is NOT
   *     KNOWABLE (no producer supplied the merge-gated count), when there is no
   *     cost to divide by (`estimatedCost <= 0` — arithmetic, not data), or when
   *     either input is non-finite.
   *   - `kloc` is a VOLUME, not a rate, and keeps its own FEA-4250 rule: `null`
   *     for zero or non-finite churn, so a volume card renders the placeholder
   *     instead of a misleading `0.0`.
   *
   * Optional + additive: a version-skewed producer that omits them degrades to
   * the client's local derivation.
   *
   * `klocPerDollar` is DEPRECATED (ISS-4667) — the KLOC-unit predecessor of
   * `locPerDollar` (thousand lines per dollar). Retained ONLY so a Desktop build
   * or cached response that predates ISS-4667 is still understood on read:
   * consumers resolve it through `resolveLocPerDollar`, which scales it into
   * LOC/$ instead of rendering a figure a thousand times too small. This repo's
   * producers no longer emit it on a session row.
   */
  kloc?: number | null;
  locPerDollar?: number | null;
  klocPerDollar?: number | null;

  mergedAuthoredPrLinesChanged?: number | null;
  /**
   * @deprecated ISS-6114 renamed this to {@link mergedAuthoredPrLinesChanged}.
   *
   * The value was never "authored PR lines" alone once the merge gate landed —
   * it is the lines changed across the MERGED PRs a session authored — and the
   * old name understated the gate by exactly the population the ticket was filed
   * about. Both qualifiers carry weight: `authored` excludes a referenced or
   * reviewed PR, `merged` excludes one still open.
   *
   * STILL EMITTED, carrying the identical value, because this is a cloud→client
   * READ contract and an installed Desktop build reads it by the old name. A
   * client that never learns the new one would silently fall back to its local
   * working-tree diff — degraded rather than broken, but wrong, and invisible.
   * Removing this alias needs explicit human approval (repo Compatibility
   * Guardrail); it is not a cleanup to fold into an unrelated change.
   */
  authoredPrLinesChanged?: number | null;
  turns?: number | null;
  toolCallsTotal?: number | null;
  steeringEpisodes?: number | null;
  autonomy?: number | null;
  tokensIn?: number | null;
  tokensOut?: number | null;
  cache?: number | null;
  cacheWrite?: number | null;

  userColor?: string | null;
  activityBuckets?: ActivityBucket[];
  span?: SessionSpan | null;
  markers?: SessionMarker[];
  throttles?: SessionThrottle[];
  phases?: SessionPhase[];
  phaseIterations?: PhaseIterations;
  phaseLoopbacks?: PhaseLoopback[];
  startedAt: Date;
  updatedAt: Date;

  recordUpdatedAt?: Date;

  lastActivityAt: Date;
  endedAt: Date | null;
  awaitingInputSince: Date | null;

  lastSyncedAt?: Date;

  transcriptDisposition?: TranscriptDisposition;

  transcriptDispositionReason?: TranscriptSkipReason;

  cloudSyncState?: AgentSessionCloudSyncState;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;

  estimatedCost: number | null;
  billingMode?: string | null;
  agentCount: number;
  toolUseCount: number;

  componentInvocationCount?: number;
  errorCount: number;
  /**
   * @deprecated ISS-13749 phase 1 of the response-field runbook: always `null`.
   * Removed from the response and the published spec in step 2 (Daveth Oakhurst
   * ruling, 2026-11-05).
   */
  baseBranch?: string | null;
  /** @deprecated ISS-13749: always `null`; removed in step 2, as `baseBranch`. */
  sourceArtifactId?: string | null;
  sourceLoopId: string | null;
  /**
   * @deprecated Read `assignee`. A compatibility alias of `assignee`, kept for
   * version-skewed web, Desktop and MCP clients that read it as the Owner
   * (ISS-12585). The cloud API fills it from the artifact assignee; the
   * recording user it used to carry (`session_detail.user_id`) is retired.
   * ISS-12613 removes it, not before 2026-11-06.
   */
  user: BasicUser | null;
  computeTarget: AgentSessionComputeTargetSummary;
  project?: AgentSessionProjectSummary | null;
};

export type AgentSessionListResponse = {
  componentScope?: string;
  items: AgentSessionListItem[];
  total: number;
  viewerScope: AgentSessionViewerScope;

  idleCount?: number;

  readSource?: ReadSource;

  pageInfo?: AgentSessionListPageInfo;
};

export type AgentSessionDetail = AgentSessionListItem & {
  metadata: JsonObject | null;

  evidenceCoverage?: SessionEvidenceCoverage;

  untrackedRepositoryTargets?: SessionUntrackedRepositoryTarget[];

  dataSyncLevel?: DataSyncLevel;
  /** @deprecated ISS-13749: always `null`; removed in step 2. */
  sourceArtifactId?: string | null;
  sourceLoopId: string | null;

  authoritativeCostUsd?: number | null;
  tokenUsageByModel: SyncedAgentSessionTokenUsage[];
  attribution: SyncedAgentSessionAttribution | null;
  agents: SyncedAgentSessionAgent[];

  rosterIncomplete?: { unreadableAgents: number | null };
  events: SyncedAgentSessionEvent[];

  eventsTruncated?: true;

  autonomyTruncated?: true;

  steeringEpisodesTruncated?: true;
  /**
   * ISS-9857: the per-event cost points the DESKTOP-LOCAL producer attributed
   * to `turnItems`, present ONLY when {@link eventsTruncated} is set. A client
   * that pages past the prefix (`GET /agent-sessions/[id]/events`, or the
   * desktop's IPC twin) re-projects the union of prefix + pages through the same
   * projector the producer ran, and without these points that re-projection
   * would have no cost to attribute. Absent on the cloud producer, which sends
   * {@link tokenEventCostBuckets} instead, and absent on a complete stream,
   * where no client re-projects. One point per token event.
   */
  tokenEventCostPoints?: TokenEventCostPoint[];
  /**
   * ISS-14591: the cloud producer's twin of {@link tokenEventCostPoints},
   * present only when {@link eventsTruncated} is set. Every token event before
   * the last prefix event, summed between consecutive turn-item timestamps;
   * each `AgentSessionEventsPage.tokenEventCostBuckets` continues from there,
   * so prefix plus every page covers the whole stream once. A sum stands in for
   * its events exactly only once every page is loaded, because only then are
   * all the item timestamps it was cut at on the client.
   */
  tokenEventCostBuckets?: TokenEventCostPoint[];
  turnItems?: TurnItem[];
  tracePhaseSources?: SessionTracePhaseSource[];
  throttleSources?: SessionTraceThrottleSource[];
  correctionSources?: SessionTraceCorrectionSource[];

  activitySegmentRows?: SyncedActivitySegmentRow[];

  activityMetrics?: SessionActivityMetricsRead;

  transcriptArchiveProgress?: TranscriptArchiveProgress;
  /**
   * FEA-3779 / FEA-4238: `true` when `activitySegmentRows` is an intentionally
   * partial, start-ordered prefix rather than the whole stored tiling. The read
   * ceiling that set it was removed by ISS-14591, so the current cloud read never
   * sets it; the key stays for clients reading a server that predates that.
   *
   * Optional + additive, and omitted/null is a DEFAULT, not an assertion: it is
   * read as complete so a session served before the read projection populated
   * this degrades to "complete" rather than fabricating truncation. It does not
   * establish completeness. Two stored shapes are genuinely partial and arrive
   * here unflagged — a pre-FEA-3779 tiling the desktop cut at its silent 500-row
   * assembly cap, and a chunked sequence whose tail has not landed (or never
   * will), since `persistSessionActivitySegments` applies chunk 0 and its
   * successors in separate transactions.
   *
   * ISS-9858: its one reader is the Session Timeline legend line
   * (`resolveTimelineTruncatedTilingLegend` in
   * `packages/app/agents/components/detail/session-timeline-coverage.ts`), which
   * discloses that later activity was not read. `projectActivitySegments` does
   * not forward it — that projection's only production caller,
   * `getPhaseTilingSpan`, reads the span bounds and nothing else, so the axis is
   * sized from the prefix while the legend says so.
   */
  activitySegmentRowsTruncated?: boolean | null;

  activitySegments?: ActivitySegment[];

  transcripts?: TranscriptAvailabilitySummary[];

  branches?: SessionBranch[];
};

export type AgentSessionUsageSummary = AgentSessionUsageCostFields & {
  componentScope?: string;
  viewerScope: AgentSessionViewerScope;
  totalSessions: number;

  earliestSessionAt: string | null;

  latestSessionAt: string | null;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  totalCacheWriteTokens: number;

  mergedPrCount?: number | null;

  medianPrSize?: number | null;

  mergedLocPerDollar?: number | null;

  mergedLocPerDollarBasis?: string;

  mergedLocPerDollarCoverage?: LocPerDollarCoverage;
  mergedKlocPerDollar?: number | null;

  penseroPointsPerDollar?: number;
  byUser: AgentSessionUsageByUser[];

  byBranch?: AgentSessionUsageByBranch[];

  byPr?: AgentSessionUsageByPr[];

  byModel?: AgentSessionUsageByModel[];

  modelFilterOptions?: AgentSessionModelFacetOption[];
  byHarness: AgentSessionHarnessBreakdown[];

  byRepository: AgentSessionRepositoryBreakdown[];

  byProject?: AgentSessionProjectFacetOption[];
  lastSyncTargets: AgentSessionLastSyncTarget[];

  comparison?: AgentSessionUsageComparison;
};

export type AgentSessionAnalytics = {
  viewerScope: AgentSessionViewerScope;
  byTool: AgentSessionToolBreakdown[];
  byAgentType: AgentSessionAgentTypeBreakdown[];

  agentRosterIncomplete?: AgentSessionAgentRosterIncompleteness;
  byRepository: AgentSessionRepositoryBreakdown[];
  byProject: AgentSessionProjectBreakdown[];

  byBranch?: AgentSessionUsageByBranch[];

  byPr?: AgentSessionUsageByPr[];
};

export const AgentSessionViewerScope = {
  Organization: "organization",
  Self: "self",
  Team: "team",
} as const;
export type AgentSessionViewerScope =
  (typeof AgentSessionViewerScope)[keyof typeof AgentSessionViewerScope];

export const AGENT_SESSION_VIEWER_SCOPE_OPTIONS = [
  AgentSessionViewerScope.Self,
  AgentSessionViewerScope.Organization,
  AgentSessionViewerScope.Team,
] as const;

export type AgentSessionsPageData = {
  list: AgentSessionListResponse;
  usage?: AgentSessionUsageSummary;
  usageError?: boolean;

  usageErrorTransient?: boolean;
};

export const SYNC_ACK_DETAIL_MAX_CHARS = 120;

export type SessionBranch = {
  name: string;
  branchArtifactId: string;
};

export const EVENTS_TRUNCATED_UNREPORTED_CAP_FIELDS = [
  "tracePhaseSources",
  "throttleSources",
  "correctionSources",
  "phases",
  "phaseIterations",
  "phaseLoopbacks",
  "throttles",
  "markers",
] as const satisfies readonly (keyof AgentSessionDetail)[];
