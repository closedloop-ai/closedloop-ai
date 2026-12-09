import type { AgentMonitorRuntimeStatus } from "../../shared/agent-monitor-status.js";
import type { AgentComponentInvocationSyncService } from "../agent-sync/agent-component-invocation-sync-service.js";
import type { AgentSessionSyncService } from "../agent-sync/agent-session-sync-service.js";
import type { SyncLaneBatchEmit } from "../agent-sync/sync-lane-cloud-health.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import type { DesktopAccountAdmission } from "../session/desktop-account-admission.js";
import type { SettingsStore } from "../settings/settings-store.js";
import type { DesktopOtelRuntime } from "../telemetry/app-otel-runtime.js";
import type { TranscriptSyncService } from "../transcript-sync/transcript-sync-service.js";
import type { AgentCaptureCoreOptions } from "./agent-dashboard-runtime-options.js";

export type AgentCaptureHostDeps = {
  userDataPath: string;
  settingsStore: SettingsStore;
  appOtelRuntime: Pick<
    DesktopOtelRuntime,
    "emitImportHealthEvent" | "emitSyncBatchEvent"
  >;
  observeSyncBatch?: SyncLaneBatchEmit;
  agentSessionSync: AgentSessionSyncService;
  agentComponentInvocationSync: AgentComponentInvocationSyncService;
  getTranscriptSync: () => TranscriptSyncService | null;
  getApiKey: () => string | null;
  getAccessToken: () => Promise<string | null>;
  getAccountAdmission: () => DesktopAccountAdmission | null;
  isDesktopSessionSignedOut: () => boolean;
  getApiOrigin: () => string;
  getCloudReadComputeTargetId: () => string | null;
  getSyncComputeTargetId: () => string | null;
  getUserIdentity: () => {
    userId: string | null;
    organizationId: string | null;
  } | null;
  subscribeUserIdentityChanged: (listener: () => void) => () => void;
  onTerminalFailure: (reason: string) => void;
  setAgentMonitorRuntimeStatus: (status: AgentMonitorRuntimeStatus) => void;
};

export function buildAgentCaptureHostOptions(
  deps: AgentCaptureHostDeps
): Omit<AgentCaptureCoreOptions, "getWindow"> {
  return {
    userDataPath: deps.userDataPath,
    getApiKey: () => deps.getApiKey(),
    getAccessToken: () => deps.getAccessToken(),
    getAccountAdmission: () => deps.getAccountAdmission(),
    isDesktopSessionSignedOut: () => deps.isDesktopSessionSignedOut(),
    getApiOrigin: () => deps.getApiOrigin(),
    getComputeTargetId: () => deps.getCloudReadComputeTargetId(),
    getSyncComputeTargetId: () => deps.getSyncComputeTargetId(),
    readSessionDeadLetterState: (id) =>
      deps.agentSessionSync.readDeadLetterState(id),
    injectSyncBackfillIds: (ids, capturedSourceKey) =>
      deps.agentSessionSync.injectBackfillIds(ids, capturedSourceKey),
    onLocalSessionDataChanged: () =>
      deps.agentSessionSync.notifyLocalSessionActivity(),
    onLocalSessionSealed: (sessionId) =>
      deps.agentSessionSync.noteSessionSealed(sessionId),
    onInitialSessionProjectionReady: () => {
      deps.agentSessionSync.refresh();
      deps.agentComponentInvocationSync.refresh();
    },
    getUserIdentity: () => deps.getUserIdentity(),
    subscribeUserIdentityChanged: (listener) =>
      deps.subscribeUserIdentityChanged(listener),
    getCollectorEnabledState: () =>
      deps.settingsStore.getCollectorEnabledState(),
    isClaudeCodeOtelCaptureEnabled: () =>
      deps.settingsStore.getClaudeCodeOtelCaptureEnabled(),
    emitImportHealth: (input) =>
      deps.appOtelRuntime.emitImportHealthEvent(input),
    emitSyncBatch: (input) => {
      deps.appOtelRuntime.emitSyncBatchEvent(input);
      deps.observeSyncBatch?.(input);
    },
    onTerminalFailure: (reason) => deps.onTerminalFailure(reason),
    setAgentMonitorRuntimeStatus: (status) =>
      deps.setAgentMonitorRuntimeStatus(status),
    onTranscriptHookEvent: (hookType, data) =>
      deps.getTranscriptSync()?.enqueueClaudeHook({
        hookType,
        sessionId:
          typeof data.session_id === "string" ? data.session_id : undefined,
        transcriptPath:
          typeof data.transcript_path === "string"
            ? data.transcript_path
            : undefined,
      }),
    onLiveTranscriptActivity: (
      harness,
      externalSessionId,
      sourcePath,
      changedPaths
    ) =>
      deps.getTranscriptSync()?.enqueueActivity({
        harness,
        externalSessionId,
        sourcePath,
        ...(changedPaths ? { changedPaths } : {}),
      }),
    log: (scope, message) => gatewayLog.info(scope, message),
  };
}
