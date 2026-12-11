import { AppExceptionOrigin } from "@closedloop-ai/telemetry-contract/app-exception-origin";
import {
  type DataSyncLevel,
  dataSyncLevelAllowsTranscripts,
} from "@repo/api/src/types/data-sync-level";
import { normalizeEnvironmentKey } from "../../shared/environment-key.js";
import {
  type SyncBurndownSnapshot,
  SyncLaneId,
} from "../../shared/sync-burndown-contract.js";
import { DesktopAgentSessionsAckReason } from "../cloud/cloud-protocol.js";
import {
  type AgentComponentInvocationSyncClientResult,
  createDesktopAgentComponentInvocationsClient,
} from "../dashboard/desktop-agent-component-invocations-client.js";
import { createDesktopClaudeCodeTelemetryClient } from "../dashboard/desktop-claude-code-telemetry-client.js";
import { createDesktopComponentsClient } from "../dashboard/desktop-components-client.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import type { DesktopAccountAdmission } from "../session/desktop-account-admission.js";
import {
  SyncBurndownLogLevel,
  SyncBurndownReporter,
} from "../sync/sync-burndown-reporter.js";
import type { DesktopOtelRuntime } from "../telemetry/app-otel-runtime.js";
import { DesktopSyncBatchOutcome } from "../telemetry/app-otel-runtime.js";
import { reportInvocationSyncMissingParents } from "../telemetry/invocation-sync-missing-parents-telemetry.js";
import { Observability } from "../telemetry/observability.js";
import { recordSyncBurndownSample } from "../telemetry/sync-burndown-gauges.js";
import { reportSyncLaneStall } from "../telemetry/sync-lane-stall-telemetry.js";
import type { SignedInUserIdentity } from "../util/user-identity.js";
import {
  AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
  buildAgentComponentInvocationSyncSourceKey,
} from "./agent-component-invocation-sync-constants.js";
import {
  AgentComponentInvocationSyncService,
  resolveAgentComponentInvocationSyncSource,
} from "./agent-component-invocation-sync-service.js";
import {
  ComponentSyncSendOutcome,
  type ComponentSyncSendResult,
} from "./agent-component-sync-dead-letter.js";
import { logTokenEventOwnerGate } from "./agent-session-sync-capabilities.js";
import type { SessionCursorBoundary } from "./agent-session-sync-cursor-prefix.js";
import type { AgentSessionPayloadPreparer } from "./agent-session-sync-payload.js";
import { createAgentSessionPayloadWorkerPreparer } from "./agent-session-sync-payload-worker-runner.js";
import { AgentSessionSyncService } from "./agent-session-sync-service.js";
import type { AgentSessionSyncServiceOptions } from "./agent-session-sync-service-options.js";
import {
  type AgentSessionSyncSource,
  buildAgentComponentSyncSourceKey,
  buildAgentSessionSyncSourceKey,
} from "./agent-session-sync-source.js";
import { logSyncTickFailure } from "./agent-session-sync-tick-failure-log.js";
import {
  ClaudeCodeTelemetrySyncService,
  resolveClaudeCodeTelemetrySyncStore,
} from "./claude-code-telemetry-sync-service.js";
import {
  type ComputeTargetLinkBlockTracker,
  createComputeTargetLinkBlockTracker,
} from "./compute-target-link-block.js";
import {
  createComputeTargetOwnershipHealer,
  sendInvocationPartWithOwnershipHeal,
} from "./compute-target-ownership-heal.js";
import { createDesktopAgentSessionsClient } from "./desktop-agent-sessions-client.js";
import { identityBoundComputeTargetId } from "./identity-bound-compute-target.js";
import { rehydrateSessionCursorWhenOwnersDerive } from "./owner-rung-cursor-rehydration.js";
import { ComputeTargetRefusalReason } from "./retained-compute-target-identity.js";
import { sessionMetadataBatchEvent } from "./sync-lane-cloud-health.js";

export type DesktopSyncLaneDeps = {
  attribution?: { start(): void; stop(): void };
  desktopSessionManager: SyncLaneSessionManager;
  getApiKey: () => string | null;
  getApiOrigin: () => string;

  getTranscriptComputeTargetId: () => string | null;

  getSyncComputeTargetId: () => string | null;

  getComputeTargetRefusal: () => ComputeTargetRefusalReason | null;
  isSessionMetadataSyncTierAllowed: () => boolean;

  hasSyncObservabilityTierBeenSet: () => boolean;

  getDataSyncLevel: () => DataSyncLevel;

  hasRecordedSyncConsent: () => boolean;
  isHttpAgentSessionSyncReady: () => boolean;

  isInitialSessionProjectionReady: () => boolean;
  /** ISS-14953: see the session lane option of the same name. */
  isLocalSessionImportSettled?: () => boolean;
  isSyncCompressionSupported: () => boolean;
  isSyncActivityChunkingSupported: () => boolean;
  isSyncPrRefChunkingSupported?: () => boolean;
  isSyncMonitoredActivitySupported?: () => boolean;
  isSyncSpanExtentSupported?: () => boolean;
  isSyncHumanTurnTimestampsSupported?: () => boolean;
  isSyncAgentTurnTimestampsSupported?: () => boolean;
  isSyncTokenEventOwnerSupported?: () => boolean;
  isSyncOperationEvidencePagingSupported?: () => boolean;
  isSyncOperationEvidenceUnboundedPagingSupported?: () => boolean;
  getSyncSource: () => AgentSessionSyncSource | null;
  waitForBackgroundSlot: () => Promise<void>;
  appOtelRuntime: DesktopOtelRuntime;

  isTranscriptSyncRunning: () => boolean;

  preparePayloads?: AgentSessionPayloadPreparer;

  onSyncBurndownSample?: (snapshot: SyncBurndownSnapshot) => void;

  computeTargetLinkBlock?: ComputeTargetLinkBlockTracker;
};

export type DesktopSyncLanes = {
  attribution?: DesktopSyncLaneDeps["attribution"];
  agentSessionSync: AgentSessionSyncService;
  agentComponentInvocationSync: AgentComponentInvocationSyncService;

  claudeCodeTelemetrySync: ClaudeCodeTelemetrySyncService;

  syncBurndownReporter: SyncBurndownReporter;

  computeTargetLinkBlock: ComputeTargetLinkBlockTracker;
};

export function createDesktopSyncLanes(
  deps: DesktopSyncLaneDeps
): DesktopSyncLanes {
  let readSessionDeadLetteredCount: () => number | undefined = () => undefined;
  let readSessionCursorBoundary: () => SessionCursorBoundary | null = () =>
    null;
  const syncBurndownReporter = buildSyncBurndownReporter(deps, () =>
    readSessionCursorBoundary()
  );
  const computeTargetLinkBlock =
    deps.computeTargetLinkBlock ?? createComputeTargetLinkBlockTracker();

  const ownershipHealer = createComputeTargetOwnershipHealer({
    reresolveComputeTargetId: () =>
      identityBoundTranscriptComputeTargetId(deps),
    log: (message) => gatewayLog.info("component-invocation-sync", message),
  });

  const laneComputeTargetId = (): string | null => {
    const onlineTargetId = deps.getTranscriptComputeTargetId();
    const boundTargetId = identityBoundTranscriptComputeTargetId(deps);
    if (
      boundTargetId === null &&
      onlineTargetId !== null &&
      deps.getComputeTargetRefusal() ===
        ComputeTargetRefusalReason.ForeignAccount
    ) {
      computeTargetLinkBlock.observeLocalOwnershipRefusal(onlineTargetId);
    }
    return boundTargetId;
  };

  const componentsClient = createDesktopComponentsClient({
    getAccessToken: () => deps.desktopSessionManager.getAccessToken(),
    getApiOrigin: () => deps.getApiOrigin(),
    getComputeTargetId: () => laneComputeTargetId(),
    onUnauthorized: (rejectedToken) =>
      deps.desktopSessionManager.invalidateAccessToken(rejectedToken),
  });
  const componentInvocationsClient =
    createDesktopAgentComponentInvocationsClient({
      getAccessToken: () => deps.desktopSessionManager.getAccessToken(),
      getApiKey: () => deps.getApiKey(),
      getApiOrigin: () => deps.getApiOrigin(),
      getComputeTargetId: () => laneComputeTargetId(),
      onUnauthorized: (rejectedToken) =>
        deps.desktopSessionManager.invalidateAccessToken(rejectedToken),
    });

  const agentSessionsHttpClient = createDesktopAgentSessionsClient({
    getAccessToken: () => deps.desktopSessionManager.getAccessToken(),
    getApiOrigin: () => deps.getApiOrigin(),
    onUnauthorized: (rejectedToken) => {
      deps.desktopSessionManager.invalidateAccessToken(rejectedToken);

      deps.desktopSessionManager.getAccessToken().catch(() => undefined);
    },
  });
  const sessionSyncOptions: AgentSessionSyncServiceOptions = {
    isCloudSyncTierAllowed: () => deps.isSessionMetadataSyncTierAllowed(),

    getDataSyncLevel: () => deps.getDataSyncLevel(),

    isHttpReady: () =>
      deps.isHttpAgentSessionSyncReady() &&
      deps.isInitialSessionProjectionReady(),

    isSyncCompressionSupported: () => deps.isSyncCompressionSupported(),

    isSyncActivityChunkingSupported: () =>
      deps.isSyncActivityChunkingSupported(),

    isSyncPrRefChunkingSupported: () =>
      deps.isSyncPrRefChunkingSupported?.() ?? false,
    isSyncMonitoredActivitySupported: () =>
      deps.isSyncMonitoredActivitySupported?.() ?? false,

    isSyncSpanExtentSupported: () =>
      deps.isSyncSpanExtentSupported?.() ?? false,
    isSyncHumanTurnTimestampsSupported: () =>
      deps.isSyncHumanTurnTimestampsSupported?.() ?? false,
    isSyncAgentTurnTimestampsSupported: () =>
      deps.isSyncAgentTurnTimestampsSupported?.() ?? false,

    isSyncTokenEventOwnerSupported: () =>
      deps.isSyncTokenEventOwnerSupported?.() ?? false,

    isSyncOperationEvidencePagingSupported: () =>
      deps.isSyncOperationEvidencePagingSupported?.() ?? false,
    isSyncOperationEvidenceUnboundedPagingSupported: () =>
      deps.isSyncOperationEvidenceUnboundedPagingSupported?.() ?? false,
    sendBatch: (batch, sendOptions) => {
      const computeTargetId = deps.getSyncComputeTargetId();
      if (computeTargetId) {
        return agentSessionsHttpClient.sendBatch(
          batch,
          computeTargetId,
          sendOptions
        );
      }

      return Promise.resolve({
        accepted: false,
        reason: DesktopAgentSessionsAckReason.TransportUnavailable,
      });
    },
    getSource: () => deps.getSyncSource(),
    isLocalSessionImportSettled: () =>
      deps.isLocalSessionImportSettled?.() ?? false,

    getSyncComputeTargetId: () => deps.getSyncComputeTargetId(),
    getSyncIdentity: () => deps.desktopSessionManager.getIdentity(),

    getActiveEnvironmentKey: () => normalizeEnvironmentKey(deps.getApiOrigin()),

    sendComponents: async (payload) => {
      const result = await componentsClient.sync(payload);
      recordAcceptedComponentRecords(
        syncBurndownReporter,
        payload.components.length,
        result
      );
      return result;
    },
    listComponentCursorRows: (sinceTs, sinceId, limit) => {
      const source = deps.getSyncSource();
      return Promise.resolve(
        source?.listComponentCursorRows?.(sinceTs, sinceId, limit) ?? []
      );
    },
    listUnreadableComponentCursorRows: (afterId, limit) => {
      const source = deps.getSyncSource();
      return Promise.resolve(
        source?.listUnreadableComponentCursorRows?.(afterId, limit) ?? []
      );
    },
    loadComponentRows: (ids) => {
      const source = deps.getSyncSource();
      return Promise.resolve(source?.loadComponentRows?.(ids) ?? []);
    },
    waitForBackgroundSlot: () => deps.waitForBackgroundSlot(),
    preparePayloads:
      deps.preparePayloads ?? createAgentSessionPayloadWorkerPreparer(),
    onBatchOutcome: (event) => {
      Observability.agentSessionSyncBatchFailed(event);
    },

    onSyncBatchTelemetry: (event) => {
      const sessionBatchEvent = sessionMetadataBatchEvent(
        event,
        event.outcome === DesktopSyncBatchOutcome.DeadLetter
          ? readSessionDeadLetteredCount()
          : undefined
      );
      deps.appOtelRuntime.emitSyncBatchEvent(sessionBatchEvent);

      computeTargetLinkBlock.observe(
        sessionBatchEvent,
        deps.getSyncComputeTargetId()
      );

      syncBurndownReporter.recordSessionBatch({
        accepted: event.outcome === DesktopSyncBatchOutcome.Success,
        payloadBytes: event.payloadBytes,

        durablyClearedRows: event.durablyClearedRows,
      });
    },

    onResumeOutcome: (outcome) => {
      syncBurndownReporter.recordSessionResumeOutcome(outcome);
    },

    onComponentSyncBatchTelemetry: (event) =>
      deps.appOtelRuntime.emitSyncBatchEvent(event),
  };
  const agentSessionSync = new AgentSessionSyncService(sessionSyncOptions);

  rehydrateSessionCursorWhenOwnersDerive(agentSessionSync, sessionSyncOptions);

  logTokenEventOwnerGate(sessionSyncOptions, (message) =>
    gatewayLog.info("agent-collectors", message)
  );
  readSessionCursorBoundary = () => agentSessionSync.readCursorBoundary();
  readSessionDeadLetteredCount = () =>
    agentSessionSync.getSyncProgress().deadLetteredSessions;
  const agentComponentInvocationSync = new AgentComponentInvocationSyncService({
    onSessionMissingParts: (entries, computeTargetId, source, canStillSend) =>
      reportInvocationSyncMissingParents({
        entries,
        computeTargetId,
        source,

        canReport: canStillSend,
        sessionSourceKey: buildAgentSessionSyncSourceKey(
          computeTargetId,
          deps.isSyncMonitoredActivitySupported?.() ?? false
        ),
      }),

    isReady: () =>
      deps.isHttpAgentSessionSyncReady() &&
      deps.isInitialSessionProjectionReady() &&
      deps.isSessionMetadataSyncTierAllowed(),
    getSource: () =>
      resolveAgentComponentInvocationSyncSource(deps.getSyncSource()),
    getComputeTargetId: () => laneComputeTargetId(),

    getSyncIdentity: () => deps.desktopSessionManager.getIdentity(),
    sendPart: (part, computeTargetId) =>
      sendInvocationPartWithOwnershipHeal({
        part,
        computeTargetId,
        client: componentInvocationsClient,
        computeTargetLinkBlock,
        emitSyncBatchEvent: (event) =>
          deps.appOtelRuntime.emitSyncBatchEvent(event),
        ownershipHealer,
        recordAccepted: (result) =>
          recordAcceptedInvocationPart(syncBurndownReporter, result),
      }),
    waitForBackgroundSlot: () => deps.waitForBackgroundSlot(),
    log: (message) => gatewayLog.info("component-invocation-sync", message),
    onSyncError: (error) => {
      if (logSyncTickFailure("component-invocation-sync", error)) {
        deps.appOtelRuntime.emitAppExceptionEvent({
          error,
          origin: AppExceptionOrigin.Main,
        });
      }
    },
  });
  const claudeCodeTelemetryClient = createDesktopClaudeCodeTelemetryClient({
    getAccessToken: () => deps.desktopSessionManager.getAccessToken(),
    getApiOrigin: () => deps.getApiOrigin(),
    getApiKey: () => deps.getApiKey(),
    getComputeTargetId: () => deps.getSyncComputeTargetId(),
    onUnauthorized: (rejectedToken) =>
      deps.desktopSessionManager.invalidateAccessToken(rejectedToken),
  });
  const claudeCodeTelemetrySync = new ClaudeCodeTelemetrySyncService({
    isReady: () =>
      deps.isHttpAgentSessionSyncReady() &&
      deps.isSessionMetadataSyncTierAllowed(),
    getAccountAdmission: () => deps.desktopSessionManager.getAccountAdmission(),
    store: () => resolveClaudeCodeTelemetrySyncStore(deps.getSyncSource()),
    getComputeTargetId: () => deps.getSyncComputeTargetId(),
    sendSession: (input, canStillSend) =>
      claudeCodeTelemetryClient.syncSession(input, canStillSend),
    log: (message) => gatewayLog.info("claude-code-telemetry-sync", message),
  });
  return {
    attribution: deps.attribution,
    agentSessionSync,
    agentComponentInvocationSync,
    claudeCodeTelemetrySync,
    syncBurndownReporter,
    computeTargetLinkBlock,
  };
}

export function identityBoundTranscriptComputeTargetId(
  deps: DesktopSyncLaneDeps
): string | null {
  return identityBoundComputeTargetId(
    deps.getTranscriptComputeTargetId(),
    deps.getSyncComputeTargetId()
  );
}

export function buildSyncBurndownReporter(
  deps: DesktopSyncLaneDeps,
  readSessionCursorBoundary: () => SessionCursorBoundary | null
): SyncBurndownReporter {
  const componentLaneReady = () => deps.isHttpAgentSessionSyncReady();
  return new SyncBurndownReporter({
    getSource: () => deps.getSyncSource(),
    getSessionSourceKey: () => {
      const computeTargetId = deps.getSyncComputeTargetId();
      return computeTargetId
        ? buildAgentSessionSyncSourceKey(
            computeTargetId,
            deps.isSyncMonitoredActivitySupported?.() ?? false
          )
        : null;
    },
    getInvocationSourceKey: () => {
      const computeTargetId = identityBoundTranscriptComputeTargetId(deps);
      return computeTargetId
        ? buildAgentComponentInvocationSyncSourceKey(computeTargetId)
        : null;
    },
    invocationTemplateSourceKey: AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
    getIdentity: () => deps.desktopSessionManager.getIdentity(),
    getTranscriptComputeTargetId: () =>
      identityBoundTranscriptComputeTargetId(deps),
    getComponentSourceKey: () => {
      const computeTargetId = identityBoundTranscriptComputeTargetId(deps);
      return computeTargetId
        ? buildAgentComponentSyncSourceKey(computeTargetId)
        : null;
    },
    readSessionCursorBoundary,
    isSessionLaneRunning: () =>
      sessionProjectionLaneReady(deps) &&
      deps.getSyncComputeTargetId() !== null,
    isInvocationLaneRunning: () =>
      sessionProjectionLaneReady(deps) &&
      identityBoundTranscriptComputeTargetId(deps) !== null,
    isTranscriptLaneRunning: () => deps.isTranscriptSyncRunning(),
    isComponentLaneRunning: () =>
      componentLaneReady() &&
      identityBoundTranscriptComputeTargetId(deps) !== null,

    isLaneDeliveryConsented: (lane) => laneDeliveryConsented(lane, deps),
    log: (level, message) => {
      if (level === SyncBurndownLogLevel.Warn) {
        gatewayLog.warn("sync-burndown", message);
        return;
      }
      gatewayLog.info("sync-burndown", message);
    },

    onSample: (snapshot) => {
      recordSyncBurndownSample(snapshot);
      deps.onSyncBurndownSample?.(snapshot);
    },
    onLaneStall: (report) => {
      reportSyncLaneStall(report);
    },
  });
}

export function recordAcceptedComponentRecords(
  reporter: SyncBurndownReporter,
  recordCount: number,
  result: ComponentSyncSendResult
): void {
  if (result.outcome === ComponentSyncSendOutcome.Accepted) {
    reporter.recordComponentRecordsSent(recordCount);
  }
}

export function recordAcceptedInvocationPart(
  reporter: SyncBurndownReporter,
  result: AgentComponentInvocationSyncClientResult
): void {
  if (result.kind === "ack" && result.ack.accepted) {
    reporter.recordInvocationPartSent();
  }
}

export type SyncLaneSessionManager = {
  getAccessToken: () => Promise<string | null>;
  getAccountAdmission: () => DesktopAccountAdmission | null;
  getIdentity: () => SignedInUserIdentity | null;
  invalidateAccessToken: (rejectedToken?: string) => void;
};

export function laneDeliveryConsented(
  lane: SyncLaneId,
  deps: DesktopSyncLaneDeps
): boolean {
  if (lane === SyncLaneId.ComponentInventory) {
    return deps.hasRecordedSyncConsent();
  }
  const sessionMetadataConsented =
    deps.isSessionMetadataSyncTierAllowed() ||
    !deps.hasSyncObservabilityTierBeenSet();
  if (lane === SyncLaneId.TranscriptArchive) {
    return (
      sessionMetadataConsented &&
      dataSyncLevelAllowsTranscripts(deps.getDataSyncLevel())
    );
  }
  return sessionMetadataConsented;
}

export function startDesktopSyncLanes(
  lanes: DesktopSyncLanes,
  options: { historicalBackfill?: boolean }
): void {
  const {
    agentSessionSync,
    agentComponentInvocationSync,
    claudeCodeTelemetrySync,
    syncBurndownReporter,
  } = lanes;
  lanes.attribution?.start();
  agentSessionSync.start(options);
  agentComponentInvocationSync.start();
  claudeCodeTelemetrySync.start();
  syncBurndownReporter.start();
}

export function stopDesktopSyncLanes(lanes: DesktopSyncLanes): void {
  const {
    agentSessionSync,
    agentComponentInvocationSync,
    claudeCodeTelemetrySync,
    syncBurndownReporter,
  } = lanes;
  lanes.attribution?.stop();
  agentSessionSync.stop();
  agentComponentInvocationSync.stop();
  claudeCodeTelemetrySync.stop();
  syncBurndownReporter.stop();
}

export function refreshDesktopSyncWriteLanes(lanes: DesktopSyncLanes): void {
  lanes.agentSessionSync.refresh();
  lanes.agentComponentInvocationSync.refresh();
}

function sessionMetadataLaneReady(deps: DesktopSyncLaneDeps): boolean {
  return (
    deps.isHttpAgentSessionSyncReady() &&
    deps.isSessionMetadataSyncTierAllowed()
  );
}

function sessionProjectionLaneReady(deps: DesktopSyncLaneDeps): boolean {
  return (
    sessionMetadataLaneReady(deps) && deps.isInitialSessionProjectionReady()
  );
}
