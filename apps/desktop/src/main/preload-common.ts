import { createRequire } from "node:module";
import type {
  DesktopSignInFraming,
  DesktopSignInMethod,
} from "@repo/api/src/types/desktop-authorize-url";
import type { DesktopFeatureFlagAssignment } from "@repo/api/src/types/desktop-feature-flags";
import type { DesktopIdentity } from "@repo/api/src/types/desktop-identity";
import type { GitHubIntegrationStatus } from "@repo/api/src/types/github";
import type {
  AgentMonitorUrl,
  DesktopAuthState,
  DesktopBrowserSignInResult,
  DesktopExistingUserResolution,
  GitHubConnectOpenRequest,
  GitHubConnectOpenResult,
  SandboxInspectResult,
} from "../renderer/types/desktop-api.js";
import { AgentMonitorIpcChannel } from "../shared/agent-monitor-ipc-channel.js";
import { ApiKeyIpcChannel } from "../shared/api-key-ipc-channel.js";
import { BinaryPathsIpcChannel } from "../shared/binary-paths-ipc-channel.js";
import {
  CLOUD_API_FETCH_CHANNEL,
  type CloudApiFetchRequest,
  type CloudApiFetchResult,
} from "../shared/cloud-api-fetch-contract.js";
import { CloudControlIpcChannel } from "../shared/cloud-control-ipc-channel.js";
import { CoachingIpcChannel } from "../shared/coaching-ipc-channel.js";
import type { CoachingHarnessResult } from "../shared/coaching-pack-contract.js";
import type {
  AgentMonitorHooksResult,
  DesktopBootstrapOrganizationInput,
  DesktopBootstrapOrganizationResult,
  DesktopSignInOptions,
  ManagedKeyHintState,
} from "../shared/contracts.js";
import { CostReconciliationIpcChannel } from "../shared/cost-reconciliation-ipc-channel.js";
import type { NotDbGuarded } from "../shared/db-host-shutdown-contract.js";
import {
  DEAD_END_TELEMETRY_CHANNEL,
  type DeadEndTelemetryPayload,
} from "../shared/dead-end-telemetry-contract.js";
import { DesktopAuthIpcChannel } from "../shared/desktop-auth-ipc-channel.js";
import { DesktopDevModeIpcChannel } from "../shared/desktop-dev-mode-channel.js";
import { DesktopFeatureFlagsIpcChannel } from "../shared/desktop-feature-flags-channel.js";
import { DesktopIdentityIpcChannel } from "../shared/desktop-identity-channel.js";
import { DesktopRendererEventChannel } from "../shared/desktop-renderer-event-channel.js";
import {
  DirectoryScopeIpcChannel,
  type DirectoryScopePickPayload,
} from "../shared/directory-scope-ipc-channel.js";
import {
  type DocsHelpGetPageResult,
  DocsHelpIpcChannel,
  type DocsHelpNavResult,
  type DocsHelpSearchResult,
  type DocsHelpStatus,
} from "../shared/docs-help-contract.js";
import { GitHubConnectIpcChannel } from "../shared/github-connect-opener-ipc-channel.js";
import { GitHubIntegrationStatusIpcChannel } from "../shared/github-integration-status-channel.js";
import { LogsActivityIpcChannel } from "../shared/logs-activity-ipc-channel.js";
import { ManagedKeyHintIpcChannel } from "../shared/managed-key-hint-ipc-channel.js";
import { MOVE_TO_APPLICATIONS_IPC_CHANNEL } from "../shared/move-to-applications-ipc-channel.js";
import { OnboardingIpcChannel } from "../shared/onboarding-ipc-channel.js";
import { RendererLifecycleIpcChannel } from "../shared/renderer-lifecycle-ipc-channel.js";
import {
  RENDERER_OTEL_EXPORT_CHANNEL,
  type RendererOtelBridgePayload,
  type RendererOtelExportResult,
} from "../shared/renderer-otel-bridge-constants.js";
import { RendererReadyPhase } from "../shared/renderer-ready-phase.js";
import { RuntimeInfoIpcChannel } from "../shared/runtime-info-ipc-channel.js";
import { SandboxIpcChannel } from "../shared/sandbox-ipc-channel.js";
import { SESSION_ANALYSIS_AGREEMENT_IPC_CHANNEL } from "../shared/session-analysis-agreement-channel.js";
import {
  SessionLimitsIpcChannel,
  type SessionLimitsSnapshot,
  type StatuslineCaptureResult,
} from "../shared/session-limits-channel.js";
import { SettingsIpcChannel } from "../shared/settings-ipc-channel.js";
import {
  SURFACE_ANALYTICS_IPC_CHANNEL,
  type SurfaceAnalyticsIpcPayload,
  type SurfaceAnalyticsIpcResult,
} from "../shared/surface-analytics-ipc-contract.js";
import {
  TRANSCRIPT_CANCEL_CHANNEL,
  TRANSCRIPT_FORCE_ARCHIVE_CHANNEL,
  TRANSCRIPT_PREPARE_CHANNEL,
  TRANSCRIPT_SAVE_CHANNEL,
  type TranscriptCancelRequest,
  type TranscriptForceArchiveRequest,
  type TranscriptForceArchiveResult,
  type TranscriptPrepareRequest,
  type TranscriptPrepareResult,
  type TranscriptSaveRequest,
  type TranscriptSaveResult,
} from "../shared/transcript-read-contract.js";
import type { TranscriptSyncStatusSnapshot } from "../shared/transcript-sync-status-contract.js";
import { UpdateIpcChannel } from "../shared/update-ipc-channel.js";
import { registerDesktopApiEventForwarders } from "./desktop-api-event-forwarders.js";
import { createRealtimeDesktopApi } from "./desktop-realtime-preload.js";
import { createDesktopSessionReplayDesktopApi } from "./desktop-session-replay-preload.js";
import {
  DESKTOP_EXISTING_USER_RESOLUTION_CHANGED_CHANNEL,
  DesktopExistingUserIpcChannel,
} from "./ipc/desktop-existing-user-ipc.js";
import { createOnboardingLocalStateDesktopApi } from "./onboarding-local-state-preload.js";
import { createProfileConfigDesktopApi } from "./profile-config-preload.js";
import { createSettingsLocalDeviceDesktopApi } from "./settings-local-device-preload.js";

declare const window: {
  dispatchEvent(event: CustomEvent<unknown>): boolean;
};

export type DesktopApiExtensions = Record<string, unknown>;

type IpcRendererLike = {
  invoke: <TChannel extends string>(
    channel: TChannel & NotDbGuarded<TChannel>,
    ...args: unknown[]
  ) => Promise<unknown>;
  send: (channel: string, ...args: unknown[]) => void;
  on?: (channel: string, listener: (...args: never[]) => void) => void;
  removeListener?: (
    channel: string,
    listener: (...args: never[]) => void
  ) => void;
};
type IpcRendererEventsLike = {
  on: (channel: string, listener: (...args: never[]) => void) => void;
};
type ElectronPreloadApi = {
  contextBridge: {
    exposeInMainWorld: (apiKey: string, api: unknown) => void;
  };
  ipcRenderer: IpcRendererLike & IpcRendererEventsLike;
};

function readMacOSMajorVersion(): number | null {
  if (process.platform !== "darwin") {
    return null;
  }
  if (typeof process.getSystemVersion !== "function") {
    return null;
  }
  const version = process.getSystemVersion();
  const major = Number.parseInt(version.split(".")[0] ?? "", 10);
  return Number.isNaN(major) ? null : major;
}

export function createDesktopApi(ipcRendererLike: IpcRendererLike) {
  return {
    platform: process.platform,
    macOSMajorVersion: readMacOSMajorVersion(),
    getSettings: () =>
      ipcRendererLike.invoke(
        SettingsIpcChannel.GetSettings
      ) as Promise<unknown>,
    getSessionLimits: () =>
      ipcRendererLike.invoke(
        SessionLimitsIpcChannel.Get
      ) as Promise<SessionLimitsSnapshot | null>,
    getStatuslineCaptureEnabled: () =>
      ipcRendererLike.invoke(
        SessionLimitsIpcChannel.GetStatuslineCaptureEnabled
      ) as Promise<boolean>,
    setStatuslineCaptureEnabled: (enabled: boolean) =>
      ipcRendererLike.invoke(
        SessionLimitsIpcChannel.SetStatuslineCaptureEnabled,
        enabled
      ) as Promise<StatuslineCaptureResult>,
    updateSettings: (partial: unknown) =>
      ipcRendererLike.invoke(
        SettingsIpcChannel.UpdateSettings,
        partial
      ) as Promise<unknown>,
    getRuntimeStatus: () =>
      ipcRendererLike.invoke(
        RuntimeInfoIpcChannel.GetRuntimeStatus
      ) as Promise<unknown>,
    getTranscriptSyncStatus: () =>
      ipcRendererLike.invoke(
        RuntimeInfoIpcChannel.GetTranscriptSyncStatus
      ) as Promise<TranscriptSyncStatusSnapshot>,
    docsHelp: {
      search: (query: string, limit?: number) =>
        ipcRendererLike.invoke(DocsHelpIpcChannel.Search, {
          query,
          ...(limit === undefined ? {} : { limit }),
        }) as Promise<DocsHelpSearchResult>,
      getPage: (docPath: string) =>
        ipcRendererLike.invoke(DocsHelpIpcChannel.GetPage, {
          path: docPath,
        }) as Promise<DocsHelpGetPageResult>,
      status: () =>
        ipcRendererLike.invoke(
          DocsHelpIpcChannel.Status
        ) as Promise<DocsHelpStatus>,
      nav: () =>
        ipcRendererLike.invoke(
          DocsHelpIpcChannel.Nav
        ) as Promise<DocsHelpNavResult>,
    },
    getApiKeyStatus: () =>
      ipcRendererLike.invoke(
        ApiKeyIpcChannel.GetApiKeyStatus
      ) as Promise<unknown>,
    setApiKey: (apiKey: string) =>
      ipcRendererLike.invoke(
        ApiKeyIpcChannel.SetApiKey,
        apiKey
      ) as Promise<unknown>,
    clearApiKey: () =>
      ipcRendererLike.invoke(ApiKeyIpcChannel.ClearApiKey) as Promise<unknown>,
    getAdminKeyStatuses: () =>
      ipcRendererLike.invoke(
        ApiKeyIpcChannel.GetAdminKeyStatuses
      ) as Promise<unknown>,
    setAdminKey: (vendor: string, key: string) =>
      ipcRendererLike.invoke(ApiKeyIpcChannel.SetAdminKey, {
        vendor,
        key,
      }) as Promise<unknown>,
    clearAdminKey: (vendor: string) =>
      ipcRendererLike.invoke(
        ApiKeyIpcChannel.ClearAdminKey,
        vendor
      ) as Promise<unknown>,
    runCostReconciliation: () =>
      ipcRendererLike.invoke(
        CostReconciliationIpcChannel.RunCostReconciliation
      ) as Promise<unknown>,
    listCostReconciliation: (query?: unknown) =>
      ipcRendererLike.invoke(
        CostReconciliationIpcChannel.ListCostReconciliation,
        query
      ) as Promise<unknown>,
    getClaudeCodeAnalytics: (query?: unknown) =>
      ipcRendererLike.invoke(
        CostReconciliationIpcChannel.GetClaudeCodeAnalytics,
        query
      ) as Promise<unknown>,
    getCloudConnectionEnabled: () =>
      ipcRendererLike.invoke(
        CloudControlIpcChannel.GetCloudConnectionEnabled
      ) as Promise<unknown>,
    setCloudConnectionEnabled: (enabled: boolean) =>
      ipcRendererLike.invoke(
        CloudControlIpcChannel.SetCloudConnectionEnabled,
        enabled
      ) as Promise<unknown>,
    getOnboardingState: () =>
      ipcRendererLike.invoke(
        OnboardingIpcChannel.GetOnboardingState
      ) as Promise<unknown>,
    completeOnboarding: (payload: unknown) =>
      ipcRendererLike.invoke(
        OnboardingIpcChannel.CompleteOnboarding,
        payload
      ) as Promise<unknown>,
    markDashboardWelcomeSeen: () =>
      ipcRendererLike.invoke(
        OnboardingIpcChannel.MarkDashboardWelcomeSeen
      ) as Promise<{
        ok: boolean;
      }>,
    setSyncObservabilityTier: (tier: string) =>
      ipcRendererLike.invoke(
        OnboardingIpcChannel.SetSyncObservabilityTier,
        tier
      ) as Promise<{ tier: string }>,
    getDataSyncLevel: () =>
      ipcRendererLike.invoke(OnboardingIpcChannel.GetDataSyncLevel) as Promise<{
        level: string;
      }>,
    setDataSyncLevel: (level: string) =>
      ipcRendererLike.invoke(
        OnboardingIpcChannel.SetDataSyncLevel,
        level
      ) as Promise<{
        level: string;
      }>,
    recordDeadEndTelemetry: (payload: DeadEndTelemetryPayload) =>
      ipcRendererLike.invoke(DEAD_END_TELEMETRY_CHANNEL, payload) as Promise<{
        ok: boolean;
      }>,
    getSyncConsentRecord: () =>
      ipcRendererLike.invoke(
        OnboardingIpcChannel.GetSyncConsentRecord
      ) as Promise<PreloadSyncConsentRecord>,
    recordSyncConsent: (payload: {
      level: string;
      organizationId: string | null;
    }) =>
      ipcRendererLike.invoke(
        OnboardingIpcChannel.RecordSyncConsent,
        payload
      ) as Promise<{ level: string; organizationId: string | null }>,
    recordSessionAnalysisAgreement: () =>
      ipcRendererLike.invoke(
        SESSION_ANALYSIS_AGREEMENT_IPC_CHANNEL
      ) as Promise<{
        ok: boolean;
      }>,
    onSyncConsentRecordChanged: (
      callback: (record: PreloadSyncConsentRecord) => void
    ) => {
      const handler = ((_event: unknown, record: PreloadSyncConsentRecord) =>
        callback(record)) as (...args: never[]) => void;
      ipcRendererLike.on?.(
        DesktopRendererEventChannel.SyncConsentChanged,
        handler
      );
      return () => {
        ipcRendererLike.removeListener?.(
          DesktopRendererEventChannel.SyncConsentChanged,
          handler
        );
      };
    },
    startDeviceOnboarding: (payload: unknown) =>
      ipcRendererLike.invoke(
        OnboardingIpcChannel.StartDeviceOnboarding,
        payload
      ) as Promise<unknown>,
    dismissOnboardingPopup: (payload: { permanent: boolean }) =>
      ipcRendererLike.invoke(
        OnboardingIpcChannel.DismissOnboardingPopup,
        payload
      ) as Promise<unknown>,
    onboardingPopupCta: () =>
      ipcRendererLike.invoke(
        OnboardingIpcChannel.OnboardingPopupCta
      ) as Promise<unknown>,
    pickSandboxDirectory: () =>
      ipcRendererLike.invoke(
        SandboxIpcChannel.PickSandboxDirectory
      ) as Promise<SandboxInspectResult | null>,
    inspectSandboxPath: (path: string) =>
      ipcRendererLike.invoke(
        SandboxIpcChannel.InspectSandboxPath,
        path
      ) as Promise<SandboxInspectResult | null>,
    pickDirectoryScopeEntry: () =>
      ipcRendererLike.invoke(
        DirectoryScopeIpcChannel.PickDirectory
      ) as Promise<DirectoryScopePickPayload | null>,
    checkForUpdate: () =>
      ipcRendererLike.invoke(
        UpdateIpcChannel.CheckForUpdate
      ) as Promise<unknown>,
    applyUpdate: () =>
      ipcRendererLike.invoke(UpdateIpcChannel.ApplyUpdate) as Promise<unknown>,
    moveToApplications: async () =>
      (await ipcRendererLike.invoke(MOVE_TO_APPLICATIONS_IPC_CHANNEL)) === true,
    getLogs: () =>
      ipcRendererLike.invoke(
        LogsActivityIpcChannel.GetLogs
      ) as Promise<unknown>,
    clearLogs: () =>
      ipcRendererLike.invoke(
        LogsActivityIpcChannel.ClearLogs
      ) as Promise<unknown>,
    getLogFilePath: () =>
      ipcRendererLike.invoke(
        LogsActivityIpcChannel.GetLogFilePath
      ) as Promise<string>,
    openLogFile: () =>
      ipcRendererLike.invoke(
        LogsActivityIpcChannel.OpenLogFile
      ) as Promise<unknown>,
    getAppVersion: () =>
      ipcRendererLike.invoke(
        RuntimeInfoIpcChannel.GetAppVersion
      ) as Promise<string>,
    generateCoachingTips: (prompt: string) =>
      ipcRendererLike.invoke(
        CoachingIpcChannel.Generate,
        prompt
      ) as Promise<CoachingHarnessResult>,
    installCoachingArtifact: (draft: string, harness?: string, kind?: string) =>
      ipcRendererLike.invoke(
        CoachingIpcChannel.Install,
        draft,
        harness,
        kind
      ) as Promise<CoachingHarnessResult>,
    getCoachingPack: () =>
      ipcRendererLike.invoke(CoachingIpcChannel.GetPack) as Promise<unknown>,
    installCoachingPack: (sourceDir: string) =>
      ipcRendererLike.invoke(
        CoachingIpcChannel.InstallPack,
        sourceDir
      ) as Promise<unknown>,
    getBinaryPaths: () =>
      ipcRendererLike.invoke(
        BinaryPathsIpcChannel.GetBinaryPaths
      ) as Promise<unknown>,
    patchBinaryPaths: (patch: unknown) =>
      ipcRendererLike.invoke(
        BinaryPathsIpcChannel.PatchBinaryPaths,
        patch
      ) as Promise<unknown>,
    detectCliTools: () =>
      ipcRendererLike.invoke(
        BinaryPathsIpcChannel.DetectCliTools
      ) as Promise<unknown>,
    exportOtelTelemetry: (payload: RendererOtelBridgePayload) =>
      ipcRendererLike.invoke(
        RENDERER_OTEL_EXPORT_CHANNEL,
        payload
      ) as Promise<RendererOtelExportResult>,
    captureSurfaceAnalytics: (payload: SurfaceAnalyticsIpcPayload) =>
      ipcRendererLike.invoke(
        SURFACE_ANALYTICS_IPC_CHANNEL,
        payload
      ) as Promise<SurfaceAnalyticsIpcResult>,
    notifyRendererReady: (
      phase: RendererReadyPhase = RendererReadyPhase.Shell
    ) => {
      ipcRendererLike.send(RendererLifecycleIpcChannel.RendererReady, phase);
    },
    getDesktopAuthState: () =>
      ipcRendererLike.invoke(
        DesktopAuthIpcChannel.GetState
      ) as Promise<DesktopAuthState>,
    beginDesktopSignIn: (
      method?: DesktopSignInMethod,
      emailHint?: string,
      framing?: DesktopSignInFraming,
      options?: DesktopSignInOptions
    ) =>
      ipcRendererLike.invoke(
        DesktopAuthIpcChannel.BeginSignIn,
        method,
        emailHint,
        framing,
        options
      ) as Promise<DesktopBrowserSignInResult>,
    cancelDesktopSignIn: () =>
      ipcRendererLike.invoke(
        DesktopAuthIpcChannel.CancelSignIn
      ) as Promise<void>,
    confirmDesktopSignIn: () =>
      ipcRendererLike.invoke(
        DesktopAuthIpcChannel.ConfirmSignIn
      ) as Promise<void>,
    createBootstrapOrganization: (input: DesktopBootstrapOrganizationInput) =>
      ipcRendererLike.invoke(
        DesktopAuthIpcChannel.CreateBootstrapOrganization,
        input
      ) as Promise<DesktopBootstrapOrganizationResult>,
    signOutDesktop: () =>
      ipcRendererLike.invoke(DesktopAuthIpcChannel.SignOut) as Promise<void>,
    cloudApiFetch: (request: CloudApiFetchRequest) =>
      ipcRendererLike.invoke(
        CLOUD_API_FETCH_CHANNEL,
        request
      ) as Promise<CloudApiFetchResult>,
    prepareTranscript: (request: TranscriptPrepareRequest) =>
      ipcRendererLike.invoke(
        TRANSCRIPT_PREPARE_CHANNEL,
        request
      ) as Promise<TranscriptPrepareResult>,
    saveTranscript: (request: TranscriptSaveRequest) =>
      ipcRendererLike.invoke(
        TRANSCRIPT_SAVE_CHANNEL,
        request
      ) as Promise<TranscriptSaveResult>,
    cancelTranscriptPrepare: (request: TranscriptCancelRequest) =>
      ipcRendererLike.invoke(
        TRANSCRIPT_CANCEL_CHANNEL,
        request
      ) as Promise<void>,
    forceArchiveTranscript: (request: TranscriptForceArchiveRequest) =>
      ipcRendererLike.invoke(
        TRANSCRIPT_FORCE_ARCHIVE_CHANNEL,
        request
      ) as Promise<TranscriptForceArchiveResult>,
    getGitHubIntegrationStatus: () =>
      ipcRendererLike.invoke(
        GitHubIntegrationStatusIpcChannel.Get
      ) as Promise<GitHubIntegrationStatus | null>,
    getDesktopIdentity: () =>
      ipcRendererLike.invoke(
        DesktopIdentityIpcChannel.Get
      ) as Promise<DesktopIdentity | null>,
    getDesktopFeatureFlags: () =>
      ipcRendererLike.invoke(
        DesktopFeatureFlagsIpcChannel.Get
      ) as Promise<DesktopFeatureFlagAssignment | null>,
    setFeatureFlagOverrides: (overrides: Readonly<Record<string, boolean>>) =>
      ipcRendererLike.invoke(
        DesktopDevModeIpcChannel.SetFeatureFlagOverrides,
        overrides
      ) as Promise<boolean>,
    getMainCheckedFeatureFlags: () =>
      ipcRendererLike.invoke(
        DesktopDevModeIpcChannel.GetCheckedFeatureFlags
      ) as Promise<unknown>,
    onMainCheckedFeatureFlagsChanged: (callback: () => void) => {
      ipcRendererLike.on?.(
        DesktopDevModeIpcChannel.CheckedFeatureFlagsChanged,
        callback
      );
      return () => {
        ipcRendererLike.removeListener?.(
          DesktopDevModeIpcChannel.CheckedFeatureFlagsChanged,
          callback
        );
      };
    },
    getE2eSeededFeatureFlags: () =>
      ipcRendererLike.invoke(
        DesktopFeatureFlagsIpcChannel.GetE2eSeed
      ) as Promise<DesktopFeatureFlagAssignment | null>,
    openGitHubConnect: (request?: GitHubConnectOpenRequest) =>
      ipcRendererLike.invoke(
        GitHubConnectIpcChannel.Open,
        request
      ) as Promise<GitHubConnectOpenResult>,
    onDesktopAuthStateChanged: (
      callback: (state: DesktopAuthState) => void
    ) => {
      const handler = ((_event: unknown, state: DesktopAuthState) =>
        callback(state)) as (...args: never[]) => void;
      ipcRendererLike.on?.(
        DesktopRendererEventChannel.AuthStateChanged,
        handler
      );
      return () => {
        ipcRendererLike.removeListener?.(
          DesktopRendererEventChannel.AuthStateChanged,
          handler
        );
      };
    },
    getExistingUserResolution: () =>
      ipcRendererLike.invoke(
        DesktopExistingUserIpcChannel.GetResolution
      ) as Promise<DesktopExistingUserResolution>,
    dismissExistingUserPrompt: () =>
      ipcRendererLike.invoke(
        DesktopExistingUserIpcChannel.DismissPrompt
      ) as Promise<void>,
    onExistingUserResolutionChanged: (
      callback: (resolution: DesktopExistingUserResolution) => void
    ) => {
      const handler = ((
        _event: unknown,
        resolution: DesktopExistingUserResolution
      ) => callback(resolution)) as (...args: never[]) => void;
      ipcRendererLike.on?.(
        DESKTOP_EXISTING_USER_RESOLUTION_CHANGED_CHANNEL,
        handler
      );
      return () => {
        ipcRendererLike.removeListener?.(
          DESKTOP_EXISTING_USER_RESOLUTION_CHANGED_CHANNEL,
          handler
        );
      };
    },
    ...createOnboardingLocalStateDesktopApi(ipcRendererLike),
    ...createProfileConfigDesktopApi(ipcRendererLike),
    ...createRealtimeDesktopApi(ipcRendererLike),
    ...createDesktopSessionReplayDesktopApi(ipcRendererLike),
    ...createSettingsLocalDeviceDesktopApi(ipcRendererLike),
    getAgentMonitorUrl: () =>
      ipcRendererLike.invoke(
        AgentMonitorIpcChannel.GetAgentMonitorUrl
      ) as Promise<AgentMonitorUrl>,
    openAgentMonitor: () =>
      ipcRendererLike.invoke(
        AgentMonitorIpcChannel.OpenAgentMonitor
      ) as Promise<unknown>,
    getAgentMonitorHooksEnabled: () =>
      ipcRendererLike.invoke(
        AgentMonitorIpcChannel.GetAgentMonitorHooksEnabled
      ) as Promise<boolean>,
    setAgentMonitorHooksEnabled: (enabled: boolean) =>
      ipcRendererLike.invoke(
        AgentMonitorIpcChannel.SetAgentMonitorHooksEnabled,
        enabled
      ) as Promise<AgentMonitorHooksResult>,
    getAllFlags: () =>
      ipcRendererLike.invoke(
        RuntimeInfoIpcChannel.GetAllFlags
      ) as Promise<unknown>,
    onFlagsChanged: (callback: () => void) => {
      ipcRendererLike.on?.(DesktopRendererEventChannel.FlagsChanged, callback);
      return () => {
        ipcRendererLike.removeListener?.(
          DesktopRendererEventChannel.FlagsChanged,
          callback
        );
      };
    },
    getAgentMonitorIngestProgress: () =>
      ipcRendererLike.invoke(
        AgentMonitorIpcChannel.GetAgentMonitorIngestProgress
      ) as Promise<{
        running: boolean;
        startedAt: number | null;
        updatedAt: number | null;
        finishedAt: number | null;
        total: number;
        parsed: number;
        imported: number;
        byHarness: Record<
          string,
          { total: number; parsed: number; imported: number; complete: boolean }
        >;
      } | null>,
    setAgentMonitorImportPaused: (paused: boolean) =>
      ipcRendererLike.invoke(
        AgentMonitorIpcChannel.SetAgentMonitorImportPaused,
        paused
      ) as Promise<void>,
    reimportAgentSessions: () =>
      ipcRendererLike.invoke(
        AgentMonitorIpcChannel.ReimportAgentSessions
      ) as Promise<void>,
    reprocessAgentLogs: () =>
      ipcRendererLike.invoke(
        AgentMonitorIpcChannel.ReprocessAgentLogs
      ) as Promise<{
        ok: boolean;
        error?: string;
      }>,
    getManagedKeyHintState: () =>
      ipcRendererLike.invoke(
        ManagedKeyHintIpcChannel.GetManagedKeyHintState
      ) as Promise<ManagedKeyHintState>,
    dismissManagedKeyHint: () =>
      ipcRendererLike.invoke(
        ManagedKeyHintIpcChannel.DismissManagedKeyHint
      ) as Promise<{
        success: boolean;
      }>,
  };
}

export function exposeDesktopApi(extensions: DesktopApiExtensions = {}): void {
  const { contextBridge, ipcRenderer } = getElectronPreloadApi();
  const desktopApi = createDesktopApi(ipcRenderer);
  contextBridge.exposeInMainWorld("desktopApi", {
    ...desktopApi,
    ...extensions,
  });
}

if (typeof window !== "undefined") {
  const { ipcRenderer } = getElectronPreloadApi();
  registerDesktopApiEventForwarders(ipcRenderer, window);
}

function getElectronPreloadApi(): ElectronPreloadApi {
  const require = createRequire(import.meta.url);
  return require("electron") as ElectronPreloadApi;
}

type PreloadSyncConsentRecord = {
  tier: string | null;
  organizationId: string | null;
  bound: boolean;
};
