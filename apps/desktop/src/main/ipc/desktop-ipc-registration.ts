import {
  OnboardingEvent,
  OnboardingStep,
} from "@closedloop-ai/telemetry-contract/app";
import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  safeStorage,
  shell,
  type WebContents,
} from "electron";
import pkg from "electron-updater";
import type { DesktopGatewayServer } from "../../server/server.js";
import type { AgentMonitorRuntimeStatus } from "../../shared/agent-monitor-status.js";
import type { CoachingPackInfo } from "../../shared/coaching-pack-contract.js";
import type { ConnectionSecurityStatus } from "../../shared/connection-security.js";
import {
  DEFAULT_DESKTOP_SETTINGS,
  type SavedConfig,
} from "../../shared/contracts.js";
import { DesktopRendererEventChannel } from "../../shared/desktop-renderer-event-channel.js";
import type { LocalSessionSourceStatus } from "../../shared/local-session-source-status.js";
import { RENDERER_OTEL_EXPORT_CHANNEL } from "../../shared/renderer-otel-bridge-constants.js";
import {
  isAgentMonitorHooksEnabled,
  setAgentMonitorHooksEnabled,
} from "../agent-monitor/agent-monitor-hooks.js";
import type { AgentSessionSyncService } from "../agent-sync/agent-session-sync-service.js";
import type { ComputeTargetLinkBlockState } from "../agent-sync/compute-target-link-block.js";
import {
  readDesktopMainCheckedFeatureFlags,
  setDesktopMainFeatureFlagOverrides,
} from "../auth/desktop-feature-flag-dev-mode.js";
import {
  type CloudSocketStatus,
  resolveOnlineComputeTargetId,
} from "../cloud/cloud-protocol.js";
import type { CloudRegistrationStartupCoordinator } from "../cloud/cloud-registration-startup.js";
import type { ComputeTargetRegistrar } from "../cloud/compute-target-registrar.js";
import type { GatewaySigningKeyStore } from "../command-signing/gateway-signing-key-store.js";
import type { ClaudeCodeAnalyticsService } from "../cost/claude-code-analytics-service.js";
import type { CostReconciliationService } from "../cost/cost-reconciliation-service.js";
import type { AgentDashboardDesignSystemRuntime } from "../dashboard/agent-dashboard-design-system-runtime.js";
import type { DocsHelpService } from "../docs-help/docs-bundle.js";
import { createGitHubConnectReturnWatch } from "../github/github-connect-return-watch.js";
import type { GatewayRecoveryManager } from "../lifecycle/gateway-recovery.js";
import type { RendererReadinessGates } from "../lifecycle/renderer-readiness-gates.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import {
  getMainLogFilePath,
  openMainLogFile,
} from "../logging/persistent-log.js";
import { resolveDesktopMachineName } from "../machine-name.js";
import type { ManagedOnboardingController } from "../onboarding/managed-onboarding-controller.js";
import { createOnboardingLocalStateSource } from "../onboarding/onboarding-local-state-source.js";
import { withIpcProfiling } from "../profiling/ipc-profiling.js";
import {
  getIpcProfilingSink,
  getRenderCommitProfilingSink,
} from "../profiling/main-profiling-sinks.js";
import type { DesktopRealtimeHost } from "../realtime/desktop-realtime-host.js";
import type { DesktopSessionManager } from "../session/desktop-session-manager.js";
import { registerSessionLimitsIpcHandlers } from "../session-limits-ipc.js";
import type { ApiKeyStore } from "../settings/api-key-store.js";
import { watchGrokSessionCollectionFlag } from "../settings/grok-collection-flag.js";
import { normalizeAndValidateOrigin } from "../settings/origin-policy.js";
import type { SettingsStore } from "../settings/settings-store.js";
import type { SyncBurndownReporter } from "../sync/sync-burndown-reporter.js";
import type { DesktopOtelRuntime } from "../telemetry/app-otel-runtime.js";
import { createDeadEndTelemetryRecorder } from "../telemetry/dead-end-telemetry-recorder.js";
import { Observability } from "../telemetry/observability.js";
import type { TelemetryOrgProvider } from "../telemetry/telemetry-org-identity.js";
import { resolveTranscriptCacheDir } from "../transcript/transcript-read-cache.js";
import {
  createLocalTranscriptResolverDeps,
  resolveLocalTranscriptPath,
} from "../transcript-sync/local-transcript-path-resolver.js";
import { transcriptSyncLaneAbsentStatus } from "../transcript-sync/transcript-sync-lane-absent-status.js";
import type { TranscriptSyncService } from "../transcript-sync/transcript-sync-service.js";
import { resolveTrustedClaudeTranscriptPath } from "../transcript-sync/trusted-transcript-path.js";
import { checkForStampedUpdates } from "../update/auto-update-wiring.js";
import type {
  PackagedUpdateState,
  PackagedUpdateStatusPayload,
} from "../update/packaged-update-state.js";
import type { DesktopUpdateLifecycleReporter } from "../update/update-lifecycle-telemetry.js";
import { desktopInstallationId } from "../util/desktop-client-attribution-provider.js";
import type { DesktopWindow } from "../window.js";
import {
  buildAgentDashboardRuntimeProgressGetters,
  buildOnboardingParseProgressReader,
  buildTranscriptForceSyncOversized,
} from "./agent-dashboard-runtime-degradations.js";
import { registerAgentMonitorIpcHandlers } from "./agent-monitor-ipc.js";
import { registerApiKeyIpcHandlers } from "./api-key-ipc.js";
import {
  type BinaryPathPatch,
  type CliBinaryTool,
  registerBinaryPathsIpcHandlers,
} from "./binary-paths-ipc.js";
import { registerCloudApiFetchIpcHandler } from "./cloud-api-fetch-ipc.js";
import { registerCloudControlIpcHandlers } from "./cloud-control-ipc.js";
import {
  buildCloudReadReadinessProjectorDeps,
  createCloudReadReadinessProjector,
} from "./cloud-read-readiness-projection.js";
import { registerCoachingIpcHandlers } from "./coaching-ipc.js";
import { registerCostReconciliationIpcHandlers } from "./cost-reconciliation-ipc.js";
import { registerDeadEndTelemetryIpcHandlers } from "./dead-end-telemetry-ipc.js";
import { registerDesktopAuthIpcHandlers } from "./desktop-auth-ipc.js";
import { registerDesktopDevModeIpcHandlers } from "./desktop-dev-mode-ipc.js";
import { registerDesktopExistingUserIpcHandlers } from "./desktop-existing-user-ipc.js";
import {
  accountGitHubConnectionReads,
  type DesktopIdentityIpcDeps,
  registerDesktopIdentityIpcHandlers,
} from "./desktop-identity-ipc.js";
import { registerDesktopRealtimeIpcHandlers } from "./desktop-realtime-ipc.js";
import { registerDirectoryScopeIpcHandlers } from "./directory-scope-ipc.js";
import { registerDocsHelpIpcHandlers } from "./docs-help-ipc.js";
import { registerE2eFeatureFlagSeedIpcHandler } from "./e2e-feature-flag-seed-ipc.js";
import { registerGitHubConnectOpenerIpcHandlers } from "./github-connect-opener-ipc.js";
import { registerLogsActivityIpcHandlers } from "./logs-activity-ipc.js";
import { registerManagedKeyHintIpcHandlers } from "./managed-key-hint-ipc.js";
import { registerMoveToApplicationsIpcHandler } from "./move-to-applications-ipc.js";
import { registerOnboardingIpcHandlers } from "./onboarding-ipc.js";
import { registerOnboardingLocalStateIpcHandlers } from "./onboarding-local-state-ipc.js";
import { registerProfileConfigIpcHandlers } from "./profile-config-ipc.js";
import { sendToRendererWindow } from "./renderer-ipc.js";
import { registerRendererLifecycleIpcHandlers } from "./renderer-lifecycle-ipc.js";
import { createRendererOtelExportHandler } from "./renderer-otel-ipc.js";
import { registerRuntimeInfoIpcHandlers } from "./runtime-info-ipc.js";
import { registerSandboxIpcHandlers } from "./sandbox-ipc.js";
import { registerSettingsIpcHandlers } from "./settings-ipc.js";
import { registerSettingsLocalDeviceIpcHandlers } from "./settings-local-device-ipc.js";
import { registerSurfaceAnalyticsIpcHandlers } from "./surface-analytics-ipc.js";
import { afterSyncConsentWritten } from "./sync-consent-written.js";
import { registerTranscriptForceArchiveIpcHandler } from "./transcript-force-archive-ipc.js";
import { registerTranscriptReadIpcHandler } from "./transcript-read-ipc.js";
import { registerTranscriptSaveIpcHandler } from "./transcript-save-ipc.js";
import { registerUpdateIpcHandlers } from "./update-ipc.js";

const { autoUpdater } = pkg;

export type DesktopIpcRegistrationDeps = {
  agentSessionSync: AgentSessionSyncService;
  apiKeyStore: ApiKeyStore;
  appOtelRuntime: DesktopOtelRuntime;
  claudeCodeAnalytics: ClaudeCodeAnalyticsService;
  cloudRegistration: Pick<ComputeTargetRegistrar, "stop">;
  cloudRegistrationStartup: CloudRegistrationStartupCoordinator;
  costReconciliation: CostReconciliationService;
  desktopSessionManager: DesktopSessionManager;
  signOutDesktop: () => Promise<void>;
  desktopWindow: DesktopWindow;
  docsHelp: DocsHelpService;
  gatewaySigningKeyStore: GatewaySigningKeyStore;

  getLegacyGatewayId: () => string;
  managedOnboarding: ManagedOnboardingController;
  recovery: GatewayRecoveryManager;
  realtimeHost: DesktopRealtimeHost;

  rendererGates: RendererReadinessGates;
  server: DesktopGatewayServer;
  settingsStore: SettingsStore;

  syncBurndownReporter: SyncBurndownReporter;

  getComputeTargetLinkBlock: () => ComputeTargetLinkBlockState | null;
  telemetryOrgProvider: TelemetryOrgProvider;

  applyBinaryPathPatch: (
    patch: BinaryPathPatch
  ) => Partial<Record<CliBinaryTool, string>>;
  applyDataSyncLevel: (level: DataSyncLevel) => void;
  applyUpdate: () => Promise<void>;
  attemptMoveToApplications: () => boolean;
  canMoveBlockedUpdateToApplications: () => boolean;
  checkForUpdate: () => Promise<{
    updateAvailable: boolean;
    currentHash: string;
    remoteHash: string;
  }>;
  coachingPacksDir: () => string;
  getActiveCoachingPackSeeded: () => CoachingPackInfo | null;
  getAgentDashboardRuntime: () => AgentDashboardDesignSystemRuntime | null;
  getAgentMonitorRuntimeStatus: () => AgentMonitorRuntimeStatus;
  getAgentMonitorUrl: () => string | null;
  getCloudConnectionEnabled: () => boolean;
  getCloudStatus: () => CloudSocketStatus;
  getConnectionSecurityStatus: () => ConnectionSecurityStatus;
  getLocalSessionSourceStatus: () => LocalSessionSourceStatus;
  getPackagedUpdateState: () => PackagedUpdateState;
  getPackagedUpdateStatusPayload: () => PackagedUpdateStatusPayload;

  getTranscriptComputeTargetId: () => string | null;
  getTranscriptSync: () => TranscriptSyncService | null;

  refreshSyncWriteLanes: () => void;
  /**
   * The signed-in account's live or verified retained target. The updater uses
   * it for ring stamping (ISS-9164), and Settings uses it for device correlation
   * across a disconnect (ISS-14948).
   */
  getAuthenticatedComputeTargetId: () => string | null;
  guardUpdateDownload: (
    result: Awaited<ReturnType<typeof autoUpdater.checkForUpdates>>
  ) => void;
  isAgentCoachingTipsEnabled: () => boolean;
  isAgentMonitorReady: () => boolean;
  isCoachingPacksEnabled: () => boolean;
  isGoldenMode: () => boolean;
  isLocalSessionSourceReady: () => boolean;
  isPlanExtractionEnabled: () => boolean;
  isShuttingDown: () => boolean;
  notifyInitialRendererLiveDbIdle: () => void;
  notifyPackagedUpdateStatus: () => void;
  notifyRendererUserInput: () => void;
  openClaudeDashboard: () => void;
  persistActiveProfileKey: (
    apiKey: string,
    provenance: "USER_CREATED" | "DESKTOP_MANAGED"
  ) => void;
  refreshTrayState: (explicitDetails?: string) => void;
  restartCloudRegistration: () => void;

  onSessionAnalysisAgreed: () => void;

  restartCollectors: () => Promise<void> | undefined;
  setApplyingDownloadedUpdate: (value: boolean) => void;
  setCloudConnectionEnabled: (enabled: boolean) => void;
  setPackagedUpdateState: (patch: Partial<PackagedUpdateState>) => void;
  transcriptStateDir: () => string;

  updateTelemetry: DesktopUpdateLifecycleReporter;
  yieldToMainLoop: () => Promise<void>;
};

function registerAllDesktopIpcHandlers(deps: DesktopIpcRegistrationDeps): void {
  const isTrustedSender = (sender: WebContents) =>
    deps.desktopWindow.isTrustedSender(sender);

  const deadEndTelemetryRecorder = createDeadEndTelemetryRecorder({
    emit: (input) => deps.appOtelRuntime.emitDeadEndEvent(input),
  });

  const onboardingLocalStateSource = createOnboardingLocalStateSource({
    transcriptStateDir: () => deps.transcriptStateDir(),
    getComputeTargetId: () => deps.getTranscriptComputeTargetId(),

    onMalformedSweepReply: () =>
      deps.appOtelRuntime.emitOnboardingEvent({
        step: OnboardingStep.Setup,
        event: OnboardingEvent.Failed,
      }),

    readParseProgress: buildOnboardingParseProgressReader(
      deps.getAgentDashboardRuntime
    ),
  });
  registerDeadEndTelemetryIpcHandlers(ipcMain, {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
    recordDeadEndTelemetry: (payload) =>
      deadEndTelemetryRecorder.record(payload),
  });

  registerRendererLifecycleIpcHandlers(ipcMain, {
    isTrustedSender: (sender) => deps.desktopWindow.isTrustedSender(sender),
    handleRendererReady: (sender, phase) =>
      deps.desktopWindow.handleRendererReady(sender, phase),
    yieldToMainLoop: () => deps.yieldToMainLoop(),
    sendToRenderer: (channel, ...args) =>
      sendToRendererWindow(deps.desktopWindow.getWindow(), channel, ...args),
    isShuttingDown: () => deps.isShuttingDown(),
    isLocalSessionSourceReady: () => deps.isLocalSessionSourceReady(),
    notifyInitialRendererLiveDbIdle: () =>
      deps.notifyInitialRendererLiveDbIdle(),
    notifyRendererUserInput: () => deps.notifyRendererUserInput(),
  });
  ipcMain.handle(
    RENDERER_OTEL_EXPORT_CHANNEL,
    createRendererOtelExportHandler({
      isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
      runtime: deps.appOtelRuntime,

      profilingSink: getRenderCommitProfilingSink() ?? undefined,
    })
  );
  registerMoveToApplicationsIpcHandler(ipcMain, {
    canMoveToApplications: () => deps.canMoveBlockedUpdateToApplications(),
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
    moveToApplications: () => deps.attemptMoveToApplications(),
  });

  registerDocsHelpIpcHandlers(ipcMain, {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
    docsHelp: deps.docsHelp,
  });
  registerRuntimeInfoIpcHandlers(ipcMain, {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),

    isRendererWindowGone: () => deps.desktopWindow.isRendererWindowGone(),
    getAppVersion: () => app.getVersion(),
    getIsPackaged: () => app.isPackaged,
    settingsStore: deps.settingsStore,

    getTranscriptSyncStatus: async () =>
      (await deps.getTranscriptSync()?.getStatusSnapshot()) ??
      transcriptSyncLaneAbsentStatus(deps.getTranscriptComputeTargetId()),
    getActivePort: () => deps.server.getActivePort(),
    getCloudStatus: () => deps.getCloudStatus(),
    getCloudConnectionEnabled: () => deps.getCloudConnectionEnabled(),
    getConnectionSecurityStatus: () => deps.getConnectionSecurityStatus(),
    isServerAlive: () => deps.server.isAlive(),
    getGatewayHealthy: () => deps.recovery.gatewayHealthy,

    ...buildAgentDashboardRuntimeProgressGetters(deps.getAgentDashboardRuntime),
    getCloudSyncProgress: () => deps.agentSessionSync.getSyncProgress(),
    getComputeTargetLinkBlock: () => deps.getComputeTargetLinkBlock(),
    getDashboardReady: () =>
      deps.rendererGates.isInitialCollectorImportComplete(),
    getAgentMonitorStatus: () => deps.getAgentMonitorRuntimeStatus(),
    getNodeUuid: desktopInstallationId,

    getCloudReadReadiness: createCloudReadReadinessProjector(
      buildCloudReadReadinessProjectorDeps(deps)
    ),
  });

  registerSettingsLocalDeviceIpcHandlers(ipcMain, {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
    getMachineName: () => resolveDesktopMachineName(),
    getPlatform: () => process.platform,
    getAppVersion: () => app.getVersion(),
    getActivePort: () => deps.server.getActivePort(),
    isServerAlive: () => deps.server.isAlive(),
    getComputeTargetId: deps.getAuthenticatedComputeTargetId,
  });
  registerCoachingIpcHandlers(ipcMain, {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
    isAgentCoachingTipsEnabled: () => deps.isAgentCoachingTipsEnabled(),
    isCoachingPacksEnabled: () => deps.isCoachingPacksEnabled(),
    getActiveCoachingPackSeeded: () => deps.getActiveCoachingPackSeeded(),
    coachingPacksDir: () => deps.coachingPacksDir(),
  });
  registerAgentMonitorIpcHandlers(ipcMain, {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
    getAgentMonitorUrl: () => deps.getAgentMonitorUrl(),
    isAgentMonitorReady: () => deps.isAgentMonitorReady(),
    isPlanExtractionEnabled: () => deps.isPlanExtractionEnabled(),
    getLocalSessionSourceStatus: () => deps.getLocalSessionSourceStatus(),
    setImportPaused: (paused) =>
      deps.getAgentDashboardRuntime()?.setImportPaused(paused),

    restartCollectors: () => deps.restartCollectors(),
    openClaudeDashboard: () => deps.openClaudeDashboard(),
    isHooksEnabled: () => isAgentMonitorHooksEnabled(),
    setHooksEnabled: (enabled) => setAgentMonitorHooksEnabled(enabled),
    isGoldenMode: () => deps.isGoldenMode(),
  });
  registerLogsActivityIpcHandlers(ipcMain, {
    getLogEntries: () => gatewayLog.getEntries(),
    clearLogs: () => gatewayLog.clear(),
    getLogFilePath: () => getMainLogFilePath(),
    openLogFile: () => openMainLogFile(),
  });

  registerSettingsIpcHandlers(ipcMain, {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
    settingsStore: deps.settingsStore,
    apiKeyStore: deps.apiKeyStore,
    isGoldenMode: () => deps.isGoldenMode(),
    cancelManagedOnboardingForUserChange: (reason) =>
      deps.managedOnboarding.cancelManagedOnboardingForUserChange(reason),
    getCloudConnectionEnabled: () => deps.getCloudConnectionEnabled(),
    setCloudConnectionEnabled: (enabled) =>
      deps.setCloudConnectionEnabled(enabled),
    sendFlagsChanged: () => {
      deps.desktopWindow.sendToRenderer(
        DesktopRendererEventChannel.FlagsChanged
      );
    },
    restartCloudRegistration: () => deps.restartCloudRegistration(),

    restartCollectors: () => {
      deps.restartCollectors()?.catch((error: unknown) => {
        gatewayLog.warn(
          "collectors",
          `restart after a collector toggle failed: ${error instanceof Error ? error.message : String(error)}`
        );
      });
    },
  });

  watchGrokSessionCollectionFlag(() => {
    deps.restartCollectors()?.catch((error: unknown) => {
      gatewayLog.warn(
        "collectors",
        `restart after the Grok flag changed failed: ${error instanceof Error ? error.message : String(error)}`
      );
    });
  });
  registerApiKeyIpcHandlers(ipcMain, {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
    apiKeyStore: deps.apiKeyStore,
    costReconciliation: deps.costReconciliation,
    cancelManagedOnboardingForUserChange: (reason) =>
      deps.managedOnboarding.cancelManagedOnboardingForUserChange(reason),
    warmTelemetryOrgIdentity: () => deps.telemetryOrgProvider.warm(),
    restartCloudRegistration: () => deps.restartCloudRegistration(),
    onApiKeyChanged: () =>
      deps.desktopSessionManager.refreshExistingUserResolution(),

    isManualApiKeyEntryDisabled: () =>
      deps.apiKeyStore.getApiKeyProvenance() === "DESKTOP_MANAGED",
    isCredentialMutationAllowed: () =>
      !deps.settingsStore.getSignOutCleanupState().isPending(),
  });
  registerCostReconciliationIpcHandlers(ipcMain, {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
    costReconciliation: deps.costReconciliation,
    claudeCodeAnalytics: deps.claudeCodeAnalytics,
  });
  registerCloudControlIpcHandlers(ipcMain, {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
    getCloudConnectionEnabled: () => deps.getCloudConnectionEnabled(),
    setCloudConnectionEnabled: (enabled) =>
      deps.setCloudConnectionEnabled(enabled),
  });
  registerOnboardingIpcHandlers(ipcMain, {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
    settingsStore: deps.settingsStore,
    apiKeyStore: deps.apiKeyStore,
    getSessionOrganizationId: () =>
      deps.desktopSessionManager.getIdentity()?.organizationId ?? null,
    getOnboardingState: () => deps.managedOnboarding.getOnboardingState(),
    cancelManagedOnboardingForUserChange: (reason) =>
      deps.managedOnboarding.cancelManagedOnboardingForUserChange(reason),
    persistActiveProfileKey: (apiKey, provenance) =>
      deps.persistActiveProfileKey(apiKey, provenance),
    warmTelemetryOrgIdentity: () => deps.telemetryOrgProvider.warm(),
    applyBinaryPathPatch: (patch) => deps.applyBinaryPathPatch(patch),
    restartCloudRegistration: () => deps.restartCloudRegistration(),
    startDeviceOnboarding: (webAppOrigin) =>
      deps.managedOnboarding.startDesktopFirstDeviceOnboarding(webAppOrigin),
    onSyncObservabilityTierChanged: () =>
      afterSyncConsentWritten({
        transcriptSync: deps.getTranscriptSync(),
        refreshSyncWriteLanes: deps.refreshSyncWriteLanes,
      }),

    sendToRenderer: (channel, ...args) => {
      deps.desktopWindow.sendToRenderer(channel, ...args);
    },
    applyDataSyncLevel: (level) => deps.applyDataSyncLevel(level),
    onSessionAnalysisAgreed: () => deps.onSessionAnalysisAgreed(),
  });

  registerOnboardingLocalStateIpcHandlers(ipcMain, {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
    isRendererWindowGone: () => deps.desktopWindow.isRendererWindowGone(),
    source: onboardingLocalStateSource,
  });
  registerBinaryPathsIpcHandlers(ipcMain, {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
    getBinaryPaths: () => deps.settingsStore.getBinaryPaths(),
    applyBinaryPathPatch: (patch) => deps.applyBinaryPathPatch(patch),
  });
  registerSandboxIpcHandlers(ipcMain, {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
  });
  registerDirectoryScopeIpcHandlers(ipcMain, {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
  });
  registerUpdateIpcHandlers(ipcMain, {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
    getPackagedUpdateState: () => deps.getPackagedUpdateState(),
    setPackagedUpdateState: (patch) => deps.setPackagedUpdateState(patch),
    getPackagedUpdateStatusPayload: () => deps.getPackagedUpdateStatusPayload(),
    checkForUpdates: () =>
      checkForStampedUpdates(deps.getAuthenticatedComputeTargetId),
    guardUpdateDownload: (result) => deps.guardUpdateDownload(result),
    checkForUpdate: () => deps.checkForUpdate(),
    notifyPackagedUpdateStatus: () => deps.notifyPackagedUpdateStatus(),
    setApplyingDownloadedUpdate: (value) => {
      deps.setApplyingDownloadedUpdate(value);
    },
    applyUpdate: () => deps.applyUpdate(),
    updateTelemetry: deps.updateTelemetry,
  });

  registerProfileConfigIpcHandlers(ipcMain, {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
    settingsStore: deps.settingsStore,
    apiKeyStore: deps.apiKeyStore,
    getGatewaySnapshot: () => ({
      gatewayPort: deps.server.getActivePort() ?? null,
      computeTarget: resolveOnlineComputeTargetId(deps.getCloudStatus()),
    }),
    cancelManagedOnboardingForUserChange: (reason) =>
      deps.managedOnboarding.cancelManagedOnboardingForUserChange(reason),
    onActiveConfigDeleted: () => onActiveConfigDeleted(deps),
    onConfigDeleted: (config) => onConfigDeleted(deps, config),
    restartCloudRegistration: () => deps.restartCloudRegistration(),
    isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
  });

  registerSurfaceAnalyticsIpcHandlers(ipcMain, {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
    captureAnalytics: (event, properties) =>
      Observability.rendererSurfaceAnalytics(event, properties),
  });

  registerDesktopAuthIpcHandlers(ipcMain, {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
    manager: deps.desktopSessionManager,
    isSignInAllowed: () =>
      !deps.settingsStore.getSignOutCleanupState().isPending(),
    signOut: deps.signOutDesktop,

    bringWindowToFront: () => deps.desktopWindow.returnFromBrowserSignIn(),
  });

  registerDesktopExistingUserIpcHandlers(ipcMain, {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
    manager: deps.desktopSessionManager,
  });

  registerCloudApiFetchIpcHandler(ipcMain, {
    isTrustedSender: (sender) => deps.desktopWindow.isTrustedSender(sender),
    getAccessToken: () => deps.desktopSessionManager.getAccessToken(),
    getAccountAdmission: () =>
      deps.settingsStore.getSignOutCleanupState().isPending()
        ? null
        : deps.desktopSessionManager.getAccountAdmission(),
    getIdentity: () => deps.desktopSessionManager.getIdentity(),
    resolveApiOrigin: () =>
      normalizeAndValidateOrigin(deps.settingsStore.getApiOrigin()),

    onUnauthorized: (rejectedToken) =>
      deps.desktopSessionManager.invalidateAccessToken(rejectedToken),
  });
  registerDesktopRealtimeIpcHandlers(ipcMain, {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
    host: deps.realtimeHost,
  });
  registerDesktopTranscriptIpcHandlers(deps);
  const accountReadDeps: DesktopIdentityIpcDeps = {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
    getAccessToken: () => deps.desktopSessionManager.getAccessToken(),
    getApiOrigin: () => deps.settingsStore.getApiOrigin(),
    getAccountAdmission: () =>
      deps.settingsStore.getSignOutCleanupState().isPending()
        ? null
        : deps.desktopSessionManager.getAccountAdmission(),
  };
  registerGitHubConnectOpenerIpcHandlers(ipcMain, {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
    getWebAppOrigin: () => deps.settingsStore.getWebAppOrigin(),
    openExternal: (url) => shell.openExternal(url),
    returnWatch: createGitHubConnectReturnWatch({
      ...accountGitHubConnectionReads(accountReadDeps),
      bringWindowToFront: () => deps.desktopWindow.returnFromBrowserSignIn(),
    }),
  });
  registerSessionLimitsIpcHandlers(ipcMain, {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
    isGoldenMode: () => deps.isGoldenMode(),
  });
  registerDesktopDevModeIpcHandlers(ipcMain, {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
    setOverrides: setDesktopMainFeatureFlagOverrides,
    readCheckedKeys: readDesktopMainCheckedFeatureFlags,
  });
  registerDesktopIdentityIpcHandlers(ipcMain, accountReadDeps);

  registerE2eFeatureFlagSeedIpcHandler(ipcMain, {
    isTrustedSender: (sender) => isTrustedSender(sender as WebContents),
    isPackaged: () => app.isPackaged,
    getArgv: () => process.argv,
    getUserDataPath: () => app.getPath("userData"),
  });

  registerManagedKeyHintIpcHandlers(ipcMain, {
    apiKeyStore: deps.apiKeyStore,
    settingsStore: deps.settingsStore,
  });
}

function registerDesktopTranscriptIpcHandlers(
  deps: DesktopIpcRegistrationDeps
): void {
  registerTranscriptReadIpcHandler(ipcMain, {
    isTrustedSender: (sender) => deps.desktopWindow.isTrustedSender(sender),
    getAccessToken: () => deps.desktopSessionManager.getAccessToken(),
    getIdentity: () => deps.desktopSessionManager.getIdentity(),
    resolveApiOrigin: () =>
      normalizeAndValidateOrigin(deps.settingsStore.getApiOrigin()),
    cacheDir: resolveTranscriptCacheDir(app.getPath("userData")),

    getLocalTranscriptPath: (externalSessionId, fileKey) =>
      resolveLocalTranscriptPath(
        createLocalTranscriptResolverDeps(
          () => deps.getAgentDashboardRuntime()?.transcriptSync ?? null,

          deps.transcriptStateDir()
        ),
        externalSessionId,
        fileKey
      ),
    resolveTrustedTranscriptPath: (candidate) =>
      resolveTrustedClaudeTranscriptPath(candidate),
  });

  registerTranscriptSaveIpcHandler(ipcMain, {
    cacheDir: resolveTranscriptCacheDir(app.getPath("userData")),
    isTrustedSender: (sender) => deps.desktopWindow.isTrustedSender(sender),
    chooseDestination: async (sender) => {
      const parent = BrowserWindow.fromWebContents(sender);
      if (!parent) {
        return undefined;
      }
      const result = await dialog.showSaveDialog(parent, {
        defaultPath: "transcript.jsonl",
      });
      return result.canceled ? undefined : result.filePath;
    },
  });

  registerTranscriptForceArchiveIpcHandler(ipcMain, {
    isTrustedSender: (sender) =>
      deps.desktopWindow.isTrustedSender(sender as WebContents),

    forceSyncOversized: buildTranscriptForceSyncOversized(
      deps.getTranscriptSync
    ),
  });
}

function onActiveConfigDeleted(deps: DesktopIpcRegistrationDeps): void {
  deps.managedOnboarding.cancelManagedOnboardingForUserChange(
    "the active saved config was deleted"
  );
  deps.settingsStore.setApiOrigin(DEFAULT_DESKTOP_SETTINGS.apiOrigin);
  deps.settingsStore.setWebAppOrigin(DEFAULT_DESKTOP_SETTINGS.webAppOrigin);
  deps.cloudRegistrationStartup.invalidate();
  deps.cloudRegistration.stop();
  deps.apiKeyStore.clearApiKey();
  deps.restartCloudRegistration();

  deps.desktopSessionManager.refreshExistingUserResolution();
  deps.telemetryOrgProvider.warm();
  deps.refreshTrayState();
}

function onConfigDeleted(
  deps: DesktopIpcRegistrationDeps,
  config: Pick<SavedConfig, "gatewayId"> | undefined
): void {
  if (!config?.gatewayId) {
    return;
  }
  const activeRuntimeGatewayId = deps.settingsStore.getActiveConfigId()
    ? null
    : deps.getLegacyGatewayId();
  if (
    !deps.settingsStore.isGatewayIdReferenced(config.gatewayId, {
      activeRuntimeGatewayId,
    })
  ) {
    deps.gatewaySigningKeyStore.delete(config.gatewayId);
  }
}

export function registerDesktopIpcHandlers(
  deps: DesktopIpcRegistrationDeps
): void {
  const profilingSink = getIpcProfilingSink();
  if (!profilingSink) {
    registerAllDesktopIpcHandlers(deps);
    return;
  }
  withIpcProfiling(ipcMain, profilingSink, () =>
    registerAllDesktopIpcHandlers(deps)
  );
}
