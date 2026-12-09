import type { AgentMonitorRuntimeStatus } from "../../shared/agent-monitor-status.js";
import type { CloudReadReadinessSnapshot } from "../../shared/cloud-read-readiness-contract.js";
import type { ConnectionSecurityStatus } from "../../shared/connection-security.js";
import { FEATURE_FLAGS } from "../../shared/feature-flags.js";
import { RuntimeInfoIpcChannel } from "../../shared/runtime-info-ipc-channel.js";
import type { AgentSessionSyncProgress } from "../agent-sync/agent-session-sync-service-options.js";
import type { ComputeTargetLinkBlockState } from "../agent-sync/compute-target-link-block.js";
import type { CloudSocketStatus } from "../cloud/cloud-protocol.js";
import type { FileAccessBlock } from "../collectors/engine/file-access-probe.js";
import type { AgentDashboardDesignSystemRuntime } from "../dashboard/agent-dashboard-design-system-runtime.js";
import type { SettingsStore } from "../settings/settings-store.js";
import type { TranscriptSyncStatusSnapshot } from "../transcript-sync/transcript-sync-options.js";
import { assertTrustedIpcSender } from "./ipc-trusted-sender.js";

type IngestProgress = ReturnType<
  AgentDashboardDesignSystemRuntime["getIngestProgress"]
>;
type MaintenanceProgress = ReturnType<
  AgentDashboardDesignSystemRuntime["getMaintenanceProgress"]
>;

type IpcMainLike = {
  handle: (
    channel: RuntimeInfoIpcChannel,
    listener: (event: unknown, ...args: unknown[]) => unknown
  ) => void;
};

export type RuntimeInfoIpcDeps = {
  isTrustedSender: (sender: unknown) => boolean;
  isRendererWindowGone?: () => boolean;
  getAppVersion: () => string;
  getIsPackaged: () => boolean;
  settingsStore: SettingsStore;
  getTranscriptSyncStatus: () => Promise<TranscriptSyncStatusSnapshot>;
  getActivePort: () => number;
  getCloudStatus: () => CloudSocketStatus;
  getCloudConnectionEnabled: () => boolean;
  getConnectionSecurityStatus: () => ConnectionSecurityStatus;
  isServerAlive: () => boolean;
  getGatewayHealthy: () => boolean;
  getIngestProgress: () => IngestProgress | null;
  getFileAccessBlocks: () => FileAccessBlock[];
  getMaintenanceProgress: () => MaintenanceProgress | null;
  getCloudSyncProgress: () => AgentSessionSyncProgress;
  getComputeTargetLinkBlock?: () => ComputeTargetLinkBlockState | null;
  getDashboardReady: () => boolean;
  getAgentMonitorStatus: () => AgentMonitorRuntimeStatus;
  getCloudReadReadiness: () => CloudReadReadinessSnapshot;
  getNodeUuid: () => string | undefined;
};

export function registerRuntimeInfoIpcHandlers(
  ipcMainLike: IpcMainLike,
  deps: RuntimeInfoIpcDeps
): void {
  ipcMainLike.handle(RuntimeInfoIpcChannel.GetAppVersion, () =>
    deps.getAppVersion()
  );
  ipcMainLike.handle(RuntimeInfoIpcChannel.GetAllFlags, () => ({
    registry: FEATURE_FLAGS,
    flags: deps.settingsStore.getAllFlags(),
  }));
  ipcMainLike.handle(RuntimeInfoIpcChannel.GetTranscriptSyncStatus, (event) => {
    assertTrustedIpcSender(deps.isTrustedSender, event);
    return deps.getTranscriptSyncStatus();
  });
  ipcMainLike.handle(RuntimeInfoIpcChannel.GetRuntimeStatus, (event) => {
    assertTrustedIpcSender(
      deps.isTrustedSender,
      event,
      deps.isRendererWindowGone
    );
    return {
      port: deps.getActivePort(),
      cloudStatus: deps.getCloudStatus(),
      apiOrigin: deps.settingsStore.getApiOrigin(),
      sandboxBaseDirectory: deps.settingsStore.getSandboxBaseDirectory(),
      connectionEnabled: deps.getCloudConnectionEnabled(),
      connectionSecurity: deps.getConnectionSecurityStatus(),
      serverAlive: deps.isServerAlive(),
      gatewayHealthy: deps.getGatewayHealthy(),
      ingest: deps.getIngestProgress(),
      fileAccessBlocks: deps.getFileAccessBlocks(),
      maintenance: deps.getMaintenanceProgress(),
      cloudSync: deps.getCloudSyncProgress(),
      computeTargetLinkBlock: deps.getComputeTargetLinkBlock?.() ?? null,
      cloudReadReadiness: deps.getCloudReadReadiness(),
      dashboardReady: deps.getDashboardReady(),
      agentMonitor: deps.getAgentMonitorStatus(),
      isPackaged: deps.getIsPackaged(),
      nodeUuid: deps.getNodeUuid(),
    };
  });
}
