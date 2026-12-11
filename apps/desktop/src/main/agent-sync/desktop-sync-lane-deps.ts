import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import {
  hasRecordedSyncConsent,
  type SyncConsentRecord,
} from "../../shared/sync-consent.js";
import type { DesktopOtelRuntime } from "../telemetry/app-otel-runtime.js";
import {
  type AgentSessionSyncCapabilities,
  syncCapabilityAccessors,
} from "./agent-session-sync-capabilities.js";
import type { AgentSessionSyncSource } from "./agent-session-sync-source.js";
import { composeAttributionService } from "./desktop-sync-lane-compose-attribution.js";
import type {
  DesktopSyncLaneDeps,
  SyncLaneSessionManager,
} from "./desktop-sync-lane-composition.js";
import {
  isLocalSessionImportSettled,
  type LocalSessionImportReport,
} from "./empty-session-store-announcement.js";
import type { ComputeTargetRefusalReason } from "./retained-compute-target-identity.js";

export type SyncLaneSettingsPort = {
  getApiOrigin(): string;
  hasSyncObservabilityTierBeenSet(): boolean;
  getDataSyncLevel(): DataSyncLevel;
  getSyncConsentRecord(): SyncConsentRecord;
};

export type SyncLaneIdentityPort = {
  computeTargetId(): string | null;
  lastLiveTargetRefusal(): ComputeTargetRefusalReason | null;
  isHttpReady(): boolean;
};

export type DesktopSyncLaneDepsParams = {
  dataDir?: string;
  desktopSessionManager: SyncLaneSessionManager;
  settings: SyncLaneSettingsPort;
  sessionSyncIdentity: SyncLaneIdentityPort;
  syncEgressGate: {
    sessionMetadataAllowed(): boolean;
  };
  rendererGates: { waitForRendererBackgroundSlot(): Promise<void> };
  appOtelRuntime: DesktopOtelRuntime;
  getApiKey: () => string | null;
  getServerCapabilities: () => AgentSessionSyncCapabilities;
  getTranscriptComputeTargetId: () => string | null;
  getDashboardRuntime: () => {
    syncSource: AgentSessionSyncSource | null;
    isInitialSessionProjectionReady(): boolean;
    getIngestProgress(): LocalSessionImportReport;
  } | null;
  getTranscriptSync: () => { isRunning(): boolean } | null;
  preparePayloads?: DesktopSyncLaneDeps["preparePayloads"];
  onSyncBurndownSample?: DesktopSyncLaneDeps["onSyncBurndownSample"];
  computeTargetLinkBlock?: DesktopSyncLaneDeps["computeTargetLinkBlock"];
};

export function buildDesktopSyncLaneDeps(
  params: DesktopSyncLaneDepsParams
): DesktopSyncLaneDeps {
  const { settings, desktopSessionManager, sessionSyncIdentity } = params;
  const hasRecordedChoice = () =>
    hasRecordedSyncConsent(
      settings.getSyncConsentRecord(),
      desktopSessionManager.getIdentity()?.organizationId ?? null
    );
  const maySync = () =>
    sessionSyncIdentity.isHttpReady() && hasRecordedChoice();
  return {
    attribution: params.dataDir
      ? composeAttributionService(params.dataDir, params, maySync)
      : undefined,
    desktopSessionManager,
    preparePayloads: params.preparePayloads,
    onSyncBurndownSample: params.onSyncBurndownSample,
    computeTargetLinkBlock: params.computeTargetLinkBlock,
    getApiKey: params.getApiKey,
    getApiOrigin: () => settings.getApiOrigin(),
    getTranscriptComputeTargetId: params.getTranscriptComputeTargetId,
    getSyncComputeTargetId: () => sessionSyncIdentity.computeTargetId(),
    getComputeTargetRefusal: () => sessionSyncIdentity.lastLiveTargetRefusal(),
    isSessionMetadataSyncTierAllowed: () =>
      params.syncEgressGate.sessionMetadataAllowed(),
    hasSyncObservabilityTierBeenSet: () =>
      settings.hasSyncObservabilityTierBeenSet(),
    getDataSyncLevel: () => settings.getDataSyncLevel(),
    hasRecordedSyncConsent: hasRecordedChoice,
    isHttpAgentSessionSyncReady: maySync,
    isInitialSessionProjectionReady: () =>
      params.getDashboardRuntime()?.isInitialSessionProjectionReady() ?? false,
    isLocalSessionImportSettled: () => {
      const report = params.getDashboardRuntime()?.getIngestProgress();
      return report !== undefined && isLocalSessionImportSettled(report);
    },
    ...syncCapabilityAccessors(params.getServerCapabilities),
    getSyncSource: () => params.getDashboardRuntime()?.syncSource ?? null,
    waitForBackgroundSlot: () =>
      params.rendererGates.waitForRendererBackgroundSlot(),
    appOtelRuntime: params.appOtelRuntime,
    isTranscriptSyncRunning: () =>
      params.getTranscriptSync()?.isRunning() ?? false,
  };
}
