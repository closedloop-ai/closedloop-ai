import { DesktopAuthStatus } from "../../shared/contracts.js";
import type { TranscriptEgressGate } from "../../shared/transcript-sync-status-contract.js";
import type { AgentDashboardDesignSystemRuntime } from "../dashboard/agent-dashboard-design-system-runtime.js";
import { createDesktopTranscriptSyncService } from "../transcript-sync/desktop-transcript-sync-factory.js";
import { resolveDesktopTranscriptStateDir } from "../transcript-sync/transcript-state-dir.js";
import type { TranscriptSyncService } from "../transcript-sync/transcript-sync-service.js";
import type { SignedInUserIdentity } from "../util/user-identity.js";
import type { UtilityProcessForkFn } from "../utility-process/node-utility-process-fork.js";
import type { SyncLaneSessionManager } from "./desktop-sync-lane-composition.js";

export type TranscriptLaneSettingsPort = {
  getApiOrigin(): string;
  getTranscriptSyncEnabled(): boolean;
};

export type TranscriptLaneEgressPort = {
  transcriptAllowed(): boolean;
  transcriptGate(): TranscriptEgressGate;
};

export type TranscriptLaneParams = {
  userDataPath: string;
  forkWorker?: UtilityProcessForkFn;
  desktopSessionManager: SyncLaneSessionManager & {
    getState(): { status: DesktopAuthStatus };
    getIdentity: () => SignedInUserIdentity | null;
  };
  settings: TranscriptLaneSettingsPort;
  syncEgressGate: TranscriptLaneEgressPort;
  getAgentDashboardRuntime: () => AgentDashboardDesignSystemRuntime | null;
  getComputeTargetId: () => string | null;
};

export function createTranscriptSyncLane(
  params: TranscriptLaneParams
): TranscriptSyncService {
  const { desktopSessionManager, settings, syncEgressGate } = params;
  return createDesktopTranscriptSyncService({
    getAccessToken: () => desktopSessionManager.getAccessToken(),
    getApiOrigin: () => settings.getApiOrigin(),
    invalidateAccessToken: (rejectedToken) =>
      desktopSessionManager.invalidateAccessToken(rejectedToken),
    stateDir: resolveDesktopTranscriptStateDir(params.userDataPath),
    ...(params.forkWorker ? { forkWorker: params.forkWorker } : {}),
    getAgentDashboardRuntime: params.getAgentDashboardRuntime,
    getComputeTargetId: params.getComputeTargetId,
    isTranscriptSyncEnabled: () => settings.getTranscriptSyncEnabled(),
    isTranscriptSyncTierAllowed: () => syncEgressGate.transcriptAllowed(),
    getTranscriptSyncTierGate: () => syncEgressGate.transcriptGate(),
    hasDesktopSessionAuth: () =>
      desktopSessionManager.getState().status ===
      DesktopAuthStatus.Authenticated,
    getSyncIdentity: () => desktopSessionManager.getIdentity(),
    getAccountHold: () =>
      params.getAgentDashboardRuntime()?.accountSourceHold ?? null,
  });
}
