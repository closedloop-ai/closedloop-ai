import {
  type AgentSessionSyncMode,
  type SyncedAgentSession as SharedSyncedAgentSession,
  type SyncedAgentSessionAgent as SharedSyncedAgentSessionAgent,
  type SyncedAgentSessionEvent as SharedSyncedAgentSessionEvent,
  SyncPayloadEncoding,
} from "@repo/api/src/types/agent-session";
import type { JsonObject, JsonValue } from "@repo/api/src/types/common";
import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import type { BillingMode } from "../../shared/billing-mode.js";

export type {
  ActivityBucket,
  PhaseIterations,
  PhaseLoopback,
  SessionMarker,
  SessionPhase,
  SessionPR,
  SessionSpan,
  SessionThrottle,
  SessionTraceCorrectionSource,
  SessionTracePhaseSource,
  SessionTraceThrottleSource,
  SyncedAgentSessionAnalytics,
  SyncedAgentSessionAttribution,
  SyncedAgentSessionChunkMeta,
  SyncedAgentSessionTokenEvent,
  SyncedAgentSessionTokenUsage,
  SyncedComponent,
} from "@repo/api/src/types/agent-session";

export const AGENT_SESSION_SYNC_SCHEMA_VERSION = 2 as const;

export type SyncJsonObject = JsonObject;
export type SyncJsonValue = JsonValue;

export type SyncedAgentSessionAgent = SharedSyncedAgentSessionAgent;
export type SyncedAgentSessionEvent = SharedSyncedAgentSessionEvent;

export type SyncedAgentSession = SharedSyncedAgentSession & {
  billingMode?: BillingMode | null;
  userId?: string | null;
  organizationId?: string | null;
  componentInvocationCount?: number | null;
  listAgentCount?: number;
  listToolUseCount?: number;
  listErrorCount?: number;
};

export type AgentSessionSyncBatch = {
  schemaVersion: typeof AGENT_SESSION_SYNC_SCHEMA_VERSION;
  batchId: string;
  syncMode: AgentSessionSyncMode;
  sessionCount: number;
  sessions: SyncedAgentSession[];
  encoding?: SyncPayloadEncoding;
  wantsAcceptedSessionIds?: boolean;
  dataSyncLevel?: DataSyncLevel;
};

export type AgentSessionSyncTransportPayload = AgentSessionSyncBatch;

export const AgentSessionSyncClass = {
  Backfill: "backfill",
  Incremental: "incremental",
} as const;
export type AgentSessionSyncClass =
  (typeof AgentSessionSyncClass)[keyof typeof AgentSessionSyncClass];

export type AgentSessionSyncBatchInput = {
  batchId: string;
  syncMode: AgentSessionSyncMode;
  sessions: SyncedAgentSession[];
  compress: boolean;
  dataSyncLevel: DataSyncLevel | undefined;
};

export function buildAgentSessionSyncBatch(
  input: AgentSessionSyncBatchInput
): AgentSessionSyncBatch {
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: input.batchId,
    syncMode: input.syncMode,
    sessionCount: input.sessions.length,
    sessions: input.sessions,
    ...(input.compress ? { encoding: SyncPayloadEncoding.Gzip } : {}),
    ...(input.dataSyncLevel === undefined
      ? {}
      : { dataSyncLevel: input.dataSyncLevel }),
    wantsAcceptedSessionIds: true,
  };
}
