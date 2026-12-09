import type {
  AgentSessionSyncMode,
  SyncedComponent,
} from "@repo/api/src/types/agent-session";
import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import type { AgentSessionStartupCatchUp } from "../../shared/startup-catch-up-contract.js";
import type {
  DesktopAgentSessionsAck,
  DesktopAgentSessionsAckReason,
  UNKNOWN_ACK_REASON,
} from "../cloud/cloud-protocol.js";
import type {
  DesktopSyncBatchOutcome,
  SessionSyncBatchEvent,
} from "../telemetry/app-otel-runtime.js";
import type { SignedInUserIdentity } from "../util/user-identity.js";
import type { ComponentSyncSendResult } from "./agent-component-sync-dead-letter.js";
import type { AgentSessionSyncTransportPayload } from "./agent-session-sync-contract.js";
import type { AgentSessionPayloadPreparer } from "./agent-session-sync-payload.js";
import type {
  AgentComponentCursorRow,
  AgentComponentUnreadableRow,
  AgentSessionSyncSource,
  DesktopAgentComponentsPayload,
} from "./agent-session-sync-source.js";
import type { OutboxResumeOutcome } from "./session-outbox-engine-state.js";
import type { SyncLaneBatchEmit } from "./sync-lane-cloud-health.js";

export type AgentSessionSyncTelemetryEvent = {
  outcome: typeof DesktopSyncBatchOutcome.Failure;

  reason: DesktopAgentSessionsAckReason | typeof UNKNOWN_ACK_REASON;
  syncMode: AgentSessionSyncMode;
  sessionCount: number;
  payloadBytes: number;
};

export type AgentSessionSyncSendOptions = {
  compress?: boolean;
};

export type AgentSessionSyncServiceOptions = {
  isHttpReady: () => boolean;

  isCloudSyncTierAllowed?: () => boolean;

  getDataSyncLevel?: () => DataSyncLevel;

  isSyncCompressionSupported?: () => boolean;

  isSyncActivityChunkingSupported?: () => boolean;

  isSyncPrRefChunkingSupported?: () => boolean;

  isSyncMonitoredActivitySupported?: () => boolean;

  isSyncSpanExtentSupported?: () => boolean;

  isSyncHumanTurnTimestampsSupported?: () => boolean;

  isSyncAgentTurnTimestampsSupported?: () => boolean;

  isSyncTokenEventOwnerSupported?: () => boolean;

  isSyncOperationEvidencePagingSupported?: () => boolean;
  isSyncOperationEvidenceUnboundedPagingSupported?: () => boolean;
  sendBatch: (
    batch: AgentSessionSyncTransportPayload,
    options?: AgentSessionSyncSendOptions
  ) => Promise<DesktopAgentSessionsAck>;
  /**
   * ISS-14953: has the local boot import finished with nothing left behind? Only
   * then can a store with no sessions be reported to the cloud as empty. Omitted
   * means unproven, so no empty batch is ever sent.
   */
  isLocalSessionImportSettled?: () => boolean;

  getSource?: () => AgentSessionSyncSource | null;

  waitForBackgroundSlot?: () => Promise<void>;

  preparePayloads?: AgentSessionPayloadPreparer;
  onBatchOutcome?: (event: AgentSessionSyncTelemetryEvent) => void;

  onSyncBatchTelemetry?: (event: SessionSyncBatchEvent) => void;

  onComponentSyncBatchTelemetry?: SyncLaneBatchEmit;

  onResumeOutcome?: (outcome: OutboxResumeOutcome) => void;

  getSyncComputeTargetId?: () => string | null;

  getSyncIdentity?: () => SignedInUserIdentity | null;

  getActiveEnvironmentKey?: () => string | null;

  sendComponents?: (
    payload: DesktopAgentComponentsPayload
  ) => Promise<ComponentSyncSendResult>;

  listComponentCursorRows?: (
    sinceTs: string,
    sinceId: string,
    limit: number
  ) => Promise<AgentComponentCursorRow[]>;
  /**
   * ISS-11446: cursor-independent reader for rows whose present `last_seen_at`
   * ranks to the keyset floor, paged by `id > afterId`. See
   * `AgentComponentUnreadableRowSweep`.
   */
  listUnreadableComponentCursorRows?: (
    afterId: string,
    limit: number
  ) => Promise<AgentComponentUnreadableRow[]>;

  loadComponentRows?: (ids: string[]) => Promise<SyncedComponent[]>;
};

export type AgentSessionSyncStartOptions = {
  historicalBackfill?: boolean;
};

export type AgentSessionSyncProgress = {
  identified: boolean;

  pendingBackfillSessions: number;

  pendingIncrementalSessions: number;

  readyBackfillSessions: number | null;
  readyIncrementalSessions: number | null;

  deliveredSessions: number | null;

  inFlightTotalSessions: number | null;

  sendingSessions: number | null;

  backfilling: boolean;

  caughtUp: boolean;

  deadLetteredSessions: number;

  deadLetteredComponents: number;

  startupCatchUp?: AgentSessionStartupCatchUp;
};
