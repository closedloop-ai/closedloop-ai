import path from "node:path";
import { fileURLToPath } from "node:url";
import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { app, dialog, ipcMain, nativeImage, shell } from "electron";
import pkg from "electron-updater";
import { configureBinaryPathsResolver } from "../server/operations/binary-path-overrides.js";
import { getCodePluginVersion } from "../server/operations/plugin-cache.js";
import { DesktopGatewayServer } from "../server/server.js";
import {
  type AgentMonitorRuntimeStatus,
  resolveCaptureLivenessStatus,
  STARTING_AGENT_MONITOR_RUNTIME_STATUS,
} from "../shared/agent-monitor-status.js";
import { EMPTY_CAPABILITIES } from "../shared/contracts.js";
import { DesktopRendererEventChannel } from "../shared/desktop-renderer-event-channel.js";
import { LOCAL_SESSION_SOURCE_STATUSES } from "../shared/local-session-source-status.js";
import { SHARED_AGENT_SESSIONS_IPC_CHANNEL_LIST } from "../shared/shared-agent-sessions-contract.js";
import { SHARED_BRANCHES_IPC_CHANNEL_LIST } from "../shared/shared-branches-contract.js";
import { syncAgentMonitorHooksOnBoot } from "./agent-monitor/agent-monitor-hooks.js";
import type { AgentComponentInvocationSyncService } from "./agent-sync/agent-component-invocation-sync-service.js";
import { createNegotiatedSessionSyncCapabilities } from "./agent-sync/agent-session-sync-capabilities.js";
import type { AgentSessionSyncService } from "./agent-sync/agent-session-sync-service.js";
import {
  type AuthSessionLaneRecovery,
  wireAuthSessionLaneRecovery,
} from "./agent-sync/auth-session-lane-recovery.js";
import {
  type ComputeTargetLinkBlockWiring,
  createComputeTargetLinkBlockWiring,
} from "./agent-sync/compute-target-link-block-wiring.js";
import {
  createDesktopSyncLanes,
  type DesktopSyncLanes,
  refreshDesktopSyncWriteLanes,
  startDesktopSyncLanes,
  stopDesktopSyncLanes,
} from "./agent-sync/desktop-sync-lane-composition.js";
import { buildDesktopSyncLaneDeps } from "./agent-sync/desktop-sync-lane-deps.js";
import * as syncLaneFactories from "./agent-sync/desktop-sync-lane-factories.js";
import { identityBoundComputeTargetId } from "./agent-sync/identity-bound-compute-target.js";
import { createSessionSyncIdentityAdapter } from "./agent-sync/retained-compute-target-identity.js";
import { createSyncEgressGateAdapter } from "./agent-sync/sync-egress-gate-adapter.js";
import { createAuthSessionLaneKicks } from "./agent-sync/sync-lane-kicks.js";
import { ApiKeyIdentityResolver } from "./auth/api-key-identity-resolver.js";
import type {
  DesktopPopHeaders,
  DesktopPopSigningRequest,
} from "./auth/desktop-pop.js";
import { signDesktopRequestWithStoredKey } from "./auth/desktop-pop-sign-utils.js";
import { GatewayIdentityStore } from "./auth/gateway-identity.js";
import type { CloudSocketStatus } from "./cloud/cloud-protocol.js";
import { CLOUD_DISABLED_BY_USER_STATUS } from "./cloud/cloud-protocol.js";
import {
  CloudRegistrationStartupCoordinator,
  logCloudRegistrationStartupFailure,
} from "./cloud/cloud-registration-startup.js";
import type { ComputeTargetRegistrar } from "./cloud/compute-target-registrar.js";
import { createConnectionLifecycleReporter } from "./cloud/connection-lifecycle-reporter.js";
import { createDesktopRegistration } from "./cloud/electron-compute-target-registrar.js";
import { createObservabilityLaneRouter } from "./cloud/observability-lane-router.js";
import type { GatewaySigningKeyStore } from "./command-signing/gateway-signing-key-store.js";
import {
  createDesktopApplicationServices,
  type DesktopApplicationOptions,
  type DesktopServices,
  type DesktopServicesHost,
} from "./composition/desktop-services.js";
import type { ClaudeCodeAnalyticsService } from "./cost/claude-code-analytics-service.js";
import type { CostReconciliationService } from "./cost/cost-reconciliation-service.js";
import {
  type MeteredUsageRow,
  reconciliationCutoffIso,
} from "./cost/reconciliation-worker.js";
import type { AgentDashboardDesignSystemRuntime } from "./dashboard/agent-dashboard-design-system-runtime.js";
import {
  DESIGN_SYSTEM_DB_IPC_CHANNELS,
  installDisabledAgentDashboardDbIpcHandlers,
} from "./dashboard/agent-dashboard-ipc-contract.js";
import { bootstrapAgentDashboardRuntime } from "./dashboard/agent-dashboard-runtime-bootstrap.js";
import { showAgentMonitorFailureNotification } from "./dashboard/agent-monitor-failure-notification.js";
import {
  type DocsHelpService,
  loadDocsHelpService,
} from "./docs-help/docs-bundle.js";
import type { BinaryPathPatch, CliBinaryTool } from "./ipc/binary-paths-ipc.js";
import { DESKTOP_AUTH_STATE_CHANGED_CHANNEL } from "./ipc/desktop-auth-ipc.js";
import { registerDesktopIpcHandlers } from "./ipc/desktop-ipc-registration.js";
import { scheduleAfterBootAdmission } from "./lifecycle/boot-admission-deadline.js";
import {
  reportDesktopShutdownFailure,
  runDesktopApplicationShutdown,
} from "./lifecycle/desktop-application-shutdown.js";
import { GatewayRecoveryManager } from "./lifecycle/gateway-recovery.js";
import { WindowShowIntent } from "./lifecycle/initial-window-reveal-gate.js";
import { RendererReadinessGates } from "./lifecycle/renderer-readiness-gates.js";
import {
  deleteRetiredHomeFiles,
  deleteRetiredStoreFiles,
} from "./lifecycle/retired-store-files.js";
import type { ShutdownResult } from "./lifecycle/shutdown.js";
import { gatewayLog } from "./logging/gateway-logger.js";
import {
  describeDesktopBootIdentity,
  readPreviousSessionLogTail,
} from "./logging/persistent-log.js";
import { resolveDesktopMachineName } from "./machine-name.js";
import type { BootstrapClaimDiagnostic } from "./onboarding/bootstrap-claim.js";
import { ManagedOnboardingController } from "./onboarding/managed-onboarding-controller.js";
import { createSessionAnalysisConsentGate } from "./onboarding/session-analysis-consent-gate.js";
import { isDesktopSetupCompleteFromState } from "./onboarding/setup-readiness.js";
import { createCoachingPackController } from "./packs/coaching-pack-controller.js";
import { resolveResourcesDir } from "./resources-dir.js";
import { reconcileDesktopAccountChange } from "./session/desktop-account-lifecycle.js";
import { DesktopCredentialStoreAdapter } from "./session/desktop-credential-store-adapter.js";
import type { DesktopSessionManager } from "./session/desktop-session-manager.js";
import type { DesktopSessionStore } from "./session/desktop-session-store.js";
import { coordinateDesktopSignOut } from "./session/desktop-sign-out.js";
import { clearOrgDirectoryCache } from "./session/org-directory-cache.js";
import {
  type SessionTerminalNotice,
  notifySessionTerminal as showSessionTerminalNotification,
} from "./session/session-terminal-notification.js";
import { SignOutLoopCleanup } from "./session/sign-out-loop-cleanup.js";
import { wireOrgDirectoryPersistence } from "./session/wire-org-directory-persistence.js";
import { SessionLimitsBoot } from "./session-limits/session-limits-boot.js";
import { createSessionLimitsGate } from "./session-limits/session-limits-gate.js";
import { createDesktopSessionMeshController } from "./session-mesh/session-mesh-desktop-composition.js";
import { resolveActiveGatewayId } from "./settings/active-gateway-id.js";
import type { ApiKeyStore } from "./settings/api-key-store.js";
import { applyDataSyncLevel } from "./settings/apply-data-sync-level.js";
import { applyBinaryPathPatchAndInvalidateCaches as applyBinaryPathOverride } from "./settings/binary-path-override.js";
import type { GoldenModeConfig } from "./settings/golden-mode.js";
import { setCloudConnectionEnabled } from "./settings/set-cloud-connection-enabled.js";
import type { SettingsStore } from "./settings/settings-store.js";
import type { SyncBurndownReporter } from "./sync/sync-burndown-reporter.js";
import type { DesktopOtelRuntime } from "./telemetry/app-otel-runtime.js";
import {
  type DesktopAppLifecycleTelemetry,
  startDesktopOtelRuntimeForBoot,
} from "./telemetry/app-otel-runtime-lifecycle.js";
import { getDesktopAppOperatingModeForTelemetry } from "./telemetry/app-telemetry-operating-mode.js";
import { Observability } from "./telemetry/observability.js";
import { createPreAuthAnalyticsIdentityReads } from "./telemetry/preauth-analytics-identity.js";
import type { TelemetryOrgProvider } from "./telemetry/telemetry-org-identity.js";
import type { DesktopShutdownDiagnostics } from "./telemetry/telemetry-protocol.js";
import { resolveDesktopTranscriptStateDir } from "./transcript-sync/transcript-state-dir.js";
import type { TranscriptSyncService } from "./transcript-sync/transcript-sync-service.js";
import { setMaterializedOpencodeRootForUserData } from "./transcript-sync/trusted-transcript-path.js";
import type { DesktopTray } from "./tray.js";
import { refreshDesktopTrayState } from "./tray-state.js";
import { installDesktopUpdateLane } from "./update/auto-update-wiring.js";
import {
  applyDevUpdate,
  checkForDevUpdate,
  DEV_UPDATE_READY_STATUS,
  type DevUpdateCheckResult,
} from "./update/dev-update-commands.js";
import { isFakeUpdateFeedActive } from "./update/fake-update-feed.js";
import { finishPackagedUpdateInstall } from "./update/finish-update-install.js";
import {
  createInitialPackagedUpdateState,
  mergePackagedUpdateState,
  type PackagedUpdateState,
  type PackagedUpdateStatusPayload,
  toPackagedUpdateStatusPayload,
} from "./update/packaged-update-state.js";
import { UpdateBlockedController } from "./update/update-blocked-controller.js";
import { guardUpdateDownloadPromise } from "./update/update-install-blocked.js";
import {
  createDesktopUpdateLifecycleReporter,
  type DesktopUpdateLifecycleReporter,
} from "./update/update-lifecycle-telemetry.js";
import { resolveUpdateRestartTargetVersion } from "./update/update-restart-target.js";
import { createUpdateTelemetryStore } from "./update/update-telemetry-store.js";
import { yieldToMainLoop } from "./util/main-loop-scheduling.js";
import type { NodeUuidStore } from "./util/node-uuid-store.js";
import { createUserIdentityChangeSubscription } from "./util/user-identity.js";
import type { DesktopWindow } from "./window.js";

const { autoUpdater } = pkg;

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export type { DesktopApplicationOptions } from "./composition/desktop-services.js";
export class DesktopApplication {
  private readonly goldenMode: GoldenModeConfig | null;
  private readonly settingsStore: SettingsStore;
  private readonly apiKeyStore: ApiKeyStore;
  private readonly gatewaySigningKeyStore: GatewaySigningKeyStore;
  private readonly desktopSessionStore: DesktopSessionStore;
  private readonly desktopSessionManager: DesktopSessionManager;
  private readonly credentialStore: DesktopCredentialStoreAdapter;
  private readonly nodeUuidStore: NodeUuidStore;
  private readonly appOtelRuntime: DesktopOtelRuntime;
  private readonly reportAuthFailure: DesktopServices["reportAuthFailure"];
  private readonly telemetryOrgProvider: TelemetryOrgProvider;
  private readonly apiKeyIdentityResolver = new ApiKeyIdentityResolver({
    getApiKey: () => this.apiKeyStore.getApiKey(),
    getApiOrigin: () => this.settingsStore.getApiOrigin(),
  });
  private readonly appLifecycleTelemetry: DesktopAppLifecycleTelemetry;
  private appOtelRuntimeStarted = false;
  private readonly updateTelemetry: DesktopUpdateLifecycleReporter;
  private readonly tray: DesktopTray;
  private readonly desktopWindow: DesktopWindow;
  private readonly server: DesktopGatewayServer;
  private readonly cloudRegistration: ComputeTargetRegistrar;
  private readonly realtimeHost: DesktopServices["realtimeHost"];
  private agentDashboardDesignSystem: AgentDashboardDesignSystemRuntime | null =
    null;
  private disabledAgentDashboardDbIpcRegistered = false;
  private readonly docsHelp: DocsHelpService = loadDocsHelpService();
  private readonly agentSessionSync: AgentSessionSyncService;
  private readonly agentComponentInvocationSync: AgentComponentInvocationSyncService;
  private readonly syncLanes: DesktopSyncLanes;
  private readonly syncBurndownReporter: SyncBurndownReporter;
  private readonly computeTargetLinkBlock: ComputeTargetLinkBlockWiring =
    createComputeTargetLinkBlockWiring(() => this.onlineComputeTargetId());
  private sessionLimitsBoot: SessionLimitsBoot | null = null;
  private readonly sessionLimitsGate = createSessionLimitsGate({
    getProducers: () => this.sessionLimitsBoot,
    isShuttingDown: () => this.shuttingDown,
    logWarning: (message) => gatewayLog.warn("session-limits", message),
  });
  private readonly sessionAnalysisConsent = createSessionAnalysisConsentGate({
    isGoldenMode: () => this.goldenMode !== null,
    isShuttingDown: () => this.shuttingDown,
    logWarning: (message) => gatewayLog.warn("agent-monitor", message),
    settings: () => this.settingsStore,
  });
  private transcriptSync: TranscriptSyncService | null;
  private authSessionLaneRecovery: AuthSessionLaneRecovery | null = null;
  private readonly costReconciliation: CostReconciliationService;
  private readonly claudeCodeAnalytics: ClaudeCodeAnalyticsService;
  private readonly recovery: GatewayRecoveryManager;
  private readonly signOutLoopCleanup: SignOutLoopCleanup;
  private readonly gatewayIdentity: GatewayIdentityStore;
  private shuttingDown = false;
  private readonly managedOnboarding: ManagedOnboardingController;
  private cloudStatus: CloudSocketStatus = { state: "idle" };
  private readonly sessionSyncIdentity = createSessionSyncIdentityAdapter({
    getIdentity: () => this.desktopSessionManager.getIdentity(),
    getAuthStatus: () => this.desktopSessionManager.getState().status,
    getApiOrigin: () => this.settingsStore.getApiOrigin(),
    getCloudStatus: () => this.cloudStatus,
  });
  private readonly cloudRegistrationStartup =
    new CloudRegistrationStartupCoordinator();
  private agentMonitorFailed = false;
  private agentMonitorFailureReason: string | null = null;
  private agentMonitorRuntimeStatus: AgentMonitorRuntimeStatus =
    STARTING_AGENT_MONITOR_RUNTIME_STATUS;
  private readonly rendererGates = new RendererReadinessGates({
    info: (scope, message) => gatewayLog.info(scope, message),
    warn: (scope, message) => gatewayLog.warn(scope, message),
  });
  private cloudConnectionEnabled: boolean;
  private readonly sessionMesh = createDesktopSessionMeshController({
    userDataPath: () => app.getPath("userData"),
    isEnabled: () => !(this.goldenMode || this.shuttingDown),
    sessionManager: () => this.desktopSessionManager,
    computeTargetId: () => this.sessionSyncIdentity.computeTargetId(),
    getApiOrigin: () => this.settingsStore.getApiOrigin(),
    log: (message) => gatewayLog.warn("session-mesh", message),
  });
  private readonly sessionSyncCapabilities =
    createNegotiatedSessionSyncCapabilities(this.sessionSyncIdentity);
  private readonly cachedCodePluginVersion = getCodePluginVersion();
  private readonly observabilityLaneRouter = createObservabilityLaneRouter({
    getIdentity: () => this.desktopSessionManager.getIdentity(),
    getAppVersion: () => app.getVersion(),
    getAccessToken: () => this.desktopSessionManager.getAccessToken(),
    getApiOrigin: () => this.settingsStore.getApiOrigin(),
    getPluginVersion: () => this.cachedCodePluginVersion,
    onUnauthorized: () => this.desktopSessionManager.invalidateAccessToken(),
    reportAuthFailure: (input) => this.reportAuthFailure(input),
    ...this.sessionSyncIdentity.observabilityLaneIdentity(),
    ...createPreAuthAnalyticsIdentityReads({
      getAuthStatus: () => this.desktopSessionManager.getState().status,
      getNodeUuid: () => this.getNodeUuidForTelemetry(),
      getOperatingMode: () =>
        getDesktopAppOperatingModeForTelemetry(this.apiKeyStore),
    }),
  });
  private readonly connectionLifecycle = createConnectionLifecycleReporter();
  private updateCheckTimer: NodeJS.Timeout | null = null;
  private readonly updateLane: ReturnType<typeof installDesktopUpdateLane>;
  private packagedUpdateState: PackagedUpdateState =
    createInitialPackagedUpdateState();
  private applyingDownloadedUpdate = false;
  private readonly updateBlockedController: UpdateBlockedController =
    new UpdateBlockedController({
      getPackagedUpdateState: () => this.packagedUpdateState,
      setPackagedUpdateState: (patch) => this.setPackagedUpdateState(patch),
      notifyPackagedUpdateStatus: () => this.notifyPackagedUpdateStatus(),
      telemetry: {
        updateFailed: (input) => Observability.electronUpdateFailed(input),
      },
      platform: {
        showMessageBox: (options) => dialog.showMessageBox(options),
        showErrorBox: (title, content) => dialog.showErrorBox(title, content),
        moveToApplicationsFolder: () =>
          app.moveToApplicationsFolder({
            conflictHandler: (conflictType) => conflictType === "exists",
          }),
      },
    });
  constructor(options?: DesktopApplicationOptions, services?: DesktopServices) {
    this.goldenMode = options?.golden ?? null;
    const wired =
      services ??
      createDesktopApplicationServices(options, this.createServicesHost());
    this.settingsStore = wired.settingsStore;
    this.apiKeyStore = wired.apiKeyStore;
    this.nodeUuidStore = wired.nodeUuidStore;
    this.appOtelRuntime = wired.appOtelRuntime;
    this.reportAuthFailure = wired.reportAuthFailure;
    this.telemetryOrgProvider = wired.telemetryOrgProvider;
    this.appLifecycleTelemetry = wired.appLifecycleTelemetry;
    this.updateTelemetry = createDesktopUpdateLifecycleReporter({
      getCurrentVersion: () => app.getVersion(),
      emit: (input) => this.appOtelRuntime.emitUpdateEvent(input),
      store: createUpdateTelemetryStore(app.getPath("userData")),
      isTelemetryLive: () => this.appOtelRuntimeStarted,
    });
    this.cloudConnectionEnabled =
      this.settingsStore.getCloudConnectionEnabled();
    this.gatewaySigningKeyStore = wired.gatewaySigningKeyStore;
    this.desktopSessionStore = wired.desktopSessionStore;
    this.desktopSessionManager = wired.desktopSessionManager;
    this.realtimeHost = wired.realtimeHost;
    this.credentialStore = new DesktopCredentialStoreAdapter({
      settingsStore: this.settingsStore,
      apiKeyStore: this.apiKeyStore,
      gatewaySigningKeyStore: this.gatewaySigningKeyStore,
      getActiveGatewayId: () => this.getActiveGatewayId(),
      getDesktopVersion: () => app.getVersion(),
      getMachineName: () => resolveDesktopMachineName(),
      getPlatform: () => process.platform,
    });
    this.tray = wired.tray;
    this.desktopWindow = wired.desktopWindow;
    this.managedOnboarding = new ManagedOnboardingController({
      settingsStore: this.settingsStore,
      apiKeyStore: this.apiKeyStore,
      desktopSessionManager: this.desktopSessionManager,
      getAccountAdmission: () => this.currentAccountAdmission(),
      isCredentialMutationAllowed: () =>
        !this.settingsStore.getSignOutCleanupState().isPending(),
      mayCommitManagedKey: (captured) =>
        this.signOutLoopCleanup.mayCommitManagedKey(
          captured,
          this.desktopSessionManager.getAccountAdmission()
        ),
      gatewaySigningKeyStore: this.gatewaySigningKeyStore,
      telemetryOrgProvider: this.telemetryOrgProvider,
      desktopWindow: this.desktopWindow,
      isShuttingDown: () => this.shuttingDown,
      showWindow: () => this.showWindow(),
      getActiveGatewayId: () => this.getActiveGatewayId(),
      resolveDesktopDeviceDescriptor: () =>
        this.credentialStore.resolveDeviceDescriptor(),
      reportDesktopPopUnavailable: (surface, reason) =>
        this.reportDesktopPopUnavailable(surface, reason),
      signDesktopRequest: (request) => this.signDesktopRequest(request),
      persistActiveProfileKey: (apiKey, provenance) =>
        this.credentialStore.persistActiveProfileKey(apiKey, provenance),
      persistActiveConfigManagedMetadata: (patch) =>
        this.credentialStore.persistManagedMetadata(patch),
      reportBootstrapClaimDiagnostic: (diagnostic) =>
        this.reportBootstrapClaimDiagnostic(diagnostic),
      restartCloudRegistration: () => this.restartCloudRegistration(),
      isDesktopSetupComplete: () => this.isDesktopSetupComplete(),
      registerOpenFileHandler: (onOpenFile) => {
        app.on("open-file", (event, filePath) => {
          event.preventDefault();
          onOpenFile(filePath);
        });
      },
      showMessageBox: (options) => dialog.showMessageBox(options),
      openExternalUrl: (url) => shell.openExternal(url),
    });
    this.gatewayIdentity = new GatewayIdentityStore(app.getPath("userData"));
    this.gatewayIdentity.loadSync();
    configureBinaryPathsResolver(() => this.settingsStore.getBinaryPaths());
    this.server = DesktopGatewayServer.createDefault(
      this.settingsStore.getWebAppOrigin(),
      resolveDesktopMachineName(),
      app.getVersion(),
      EMPTY_CAPABILITIES,
      () => this.settingsStore.getWebAppOrigin(),
      this.isProdOriginsOnly(),
      () => this.recovery.onUnexpectedClose(),
      () => this.getActiveGatewayId(),
      () => this.isDesktopSetupComplete()
    );
    this.cloudRegistration = createDesktopRegistration({
      getAccessTokenIssuedBy: (origin) =>
        this.desktopSessionManager.getAccessTokenIssuedBy(origin),
      onUnauthorized: (rejectedToken) =>
        this.desktopSessionManager.invalidateAccessToken(rejectedToken),
      getApiOrigin: () => this.settingsStore.getApiOrigin(),
      getAccountAdmission: () => this.currentAccountAdmission(),
      apiKeyStore: this.apiKeyStore,
      signDesktopRequest: (request) => this.signDesktopRequest(request),
      onDesktopPopUnavailable: (surface, reason) =>
        this.reportDesktopPopUnavailable(surface, reason),
      getGatewayId: () => this.credentialStore.getUpgradeCapableGatewayId(),
      machineName: resolveDesktopMachineName(),
      pluginVersion: this.cachedCodePluginVersion,
      desktopClientVersion: app.getVersion(),
      reportAuthFailure: (input) => this.reportAuthFailure(input),
      onRegistered: (computeTargetId, serverCapabilities) => {
        this.sessionSyncCapabilities.recordRegistration(
          computeTargetId,
          serverCapabilities
        );
        this.connectionLifecycle.recordRegistration(computeTargetId);
      },
      onStatusChange: (status) => this.onCloudRegistrationStatus(status),
      onConnectionLost: (reason) => this.connectionLifecycle.reportLost(reason),
    });
    const syncLanes = createDesktopSyncLanes(
      buildDesktopSyncLaneDeps({
        dataDir: app.getPath("userData"),
        computeTargetLinkBlock: this.computeTargetLinkBlock.tracker,
        desktopSessionManager: this.desktopSessionManager,
        settings: this.settingsStore,
        sessionSyncIdentity: this.sessionSyncIdentity,
        syncEgressGate: this.syncEgressGate,
        rendererGates: this.rendererGates,
        appOtelRuntime: this.appOtelRuntime,
        getApiKey: () => this.apiKeyStore.getApiKey(),
        getServerCapabilities: () => this.sessionSyncCapabilities.current(),
        getTranscriptComputeTargetId: () => this.onlineComputeTargetId(),
        getDashboardRuntime: () => this.agentDashboardDesignSystem,
        getTranscriptSync: () => this.transcriptSync,
      })
    );
    this.agentSessionSync = syncLanes.agentSessionSync;
    this.agentComponentInvocationSync = syncLanes.agentComponentInvocationSync;
    this.syncLanes = syncLanes;
    this.syncBurndownReporter = syncLanes.syncBurndownReporter;
    this.wireAuthSessionSubscriptions();
    setMaterializedOpencodeRootForUserData(app.getPath("userData"));
    this.transcriptSync = this.settingsStore.getTranscriptSyncEnabled()
      ? this.createTranscriptSyncService()
      : null;
    this.costReconciliation = wired.costReconciliation;
    this.claudeCodeAnalytics = wired.claudeCodeAnalytics;
    this.recovery = new GatewayRecoveryManager({
      probe: () => this.probeGatewayAlive(),
      restart: () => this.server.restart(),
      getCloudStatus: () => this.cloudStatus,
      refreshTray: (detail) => this.refreshTrayState(detail),
      log: (level, msg) => gatewayLog[level]("gateway-recovery", msg),
      isShuttingDown: () => this.shuttingDown,
    });
    this.signOutLoopCleanup = new SignOutLoopCleanup({
      settingsStore: this.settingsStore,
      apiKeyStore: this.apiKeyStore,
      desktopSessionStore: this.desktopSessionStore,
      rotateLegacyGatewayIdentity: () => this.gatewayIdentity.rotateSync(),
      log: (message) => gatewayLog.warn("sign-out-cleanup", message),
    });
    const { UpdateAvailable, UpdateStatus } = DesktopRendererEventChannel;
    this.updateLane = installDesktopUpdateLane({
      getPackagedUpdateState: () => this.packagedUpdateState,
      setPackagedUpdateState: (patch) => this.setPackagedUpdateState(patch),
      notifyPackagedUpdateStatus: () => this.notifyPackagedUpdateStatus(),
      handleUpdateInstallBlocked: (version) =>
        this.updateBlockedController.handleUpdateInstallBlocked(version),
      guardUpdateDownload: (result) => this.guardUpdateDownload(result),
      sendUpdateAvailableToRenderer: (payload) =>
        this.desktopWindow.sendToRenderer(UpdateAvailable, payload),
      checkForUpdate: () => this.checkForUpdate(),
      getComputeTargetId: () => this.updaterComputeTargetId(),
      notifyRendererDevUpdateReady: () =>
        this.desktopWindow.sendToRenderer(
          UpdateStatus,
          DEV_UPDATE_READY_STATUS
        ),
      getUpdateCheckTimer: () => this.updateCheckTimer,
      setUpdateCheckTimer: (timer) => {
        this.updateCheckTimer = timer;
      },
      updateTelemetry: this.updateTelemetry,
    });
    this.registerIpcHandlers();
    this.managedOnboarding.registerOnboardingFileOpenHandler();
  }
  private createServicesHost(): DesktopServicesHost {
    return {
      beginSignInAnalytics: this.observabilityLaneRouter.beginSignInAnalytics,
      onRendererNavigationReady: () => this.notifyPackagedUpdateStatus(),
      checkForUpdatesNow: (onUpToDate) => this.updateLane.checkNow(onUpToDate),
      sendProductAnalytics: this.observabilityLaneRouter.sendAnalytics,
      flushProductAnalytics: this.observabilityLaneRouter.flushAnalytics,
      sendDesktopTelemetry: this.observabilityLaneRouter.sendTelemetry,
      flushDesktopTelemetry: this.observabilityLaneRouter.flushTelemetry,
      getActiveGatewayId: () => this.getActiveGatewayId(),
      getNodeUuidForTelemetry: () => this.getNodeUuidForTelemetry(),
      getAppOperatingModeForTelemetry: () =>
        getDesktopAppOperatingModeForTelemetry(this.apiKeyStore),
      getAgentMonitorRuntimeStatusKindForTelemetry: () =>
        resolveCaptureLivenessStatus(
          this.agentMonitorRuntimeStatus,
          this.agentMonitorFailed
        ),
      signDesktopRequest: (request) => this.signDesktopRequest(request),
      resolveDesktopDeviceDescriptor: () =>
        this.credentialStore.resolveDeviceDescriptor(),
      publishDesktopAuthState: (state) =>
        this.desktopWindow.sendToRenderer(
          DESKTOP_AUTH_STATE_CHANGED_CHANNEL,
          state
        ),
      getDesktopAccountAdmission: () => this.currentAccountAdmission(),
      onDesktopAccountChanged: (admission) =>
        reconcileDesktopAccountChange(admission, {
          clearOrgDirectory: clearOrgDirectoryCache,
          stopCloud: () => {
            this.cloudRegistrationStartup.invalidate();
            this.cloudRegistration.stop();
          },
          realtime: this.realtimeHost,
          forgetSessionSyncIdentity: () => this.sessionSyncIdentity.forget(),
          mayRestartCloud: () => this.cloudConnectionEnabled,
          restartCloud: () => this.restartCloudRegistration(),
        }),
      maybeAutoProvisionManagedKey: () =>
        this.managedOnboarding.maybeAutoProvisionManagedKey(),
      loadAgentDashboardMeteredUsageRows: () =>
        this.loadAgentDashboardMeteredUsageRows(),
      rendererGates: this.rendererGates,
    };
  }

  getNodeUuidForTelemetry(): string {
    return this.nodeUuidStore.getOrCreateNodeUuid();
  }

  async boot(): Promise<void> {
    gatewayLog.setVerbose(this.settingsStore.getAll().verboseLogging);
    this.appOtelRuntimeStarted = await startDesktopOtelRuntimeForBoot({
      runtime: this.appOtelRuntime,
      logWarning: (tag, message) => gatewayLog.warn(tag, message),
    });
    this.appLifecycleTelemetry.start();
    this.updateTelemetry.onBoot();
    this.telemetryOrgProvider.warm();
    gatewayLog.info("startup", describeDesktopBootIdentity());

    if (process.platform === "darwin" && app.dock) {
      const dockIcon = nativeImage.createFromPath(
        path.join(resolveResourcesDir(), "icon-1024.png")
      );
      app.dock.setIcon(dockIcon);
    }

    this.tray.init({
      onOpen: () => this.showWindow(),
      onOpenClaudeDashboard: () => this.openClaudeDashboard(),
    });
    this.registerDisabledAgentDashboardDbIpcHandlers();
    this.desktopWindow.init();
    await this.signOutLoopCleanup.resumeIfPending().catch((error) => {
      gatewayLog.warn(
        "sign-out-cleanup",
        `Pending cleanup remains active: ${error instanceof Error ? error.message : String(error)}`
      );
    });
    if (this.settingsStore.getSignOutCleanupState().isPending()) {
      this.desktopSessionManager.signOut().catch(() => undefined);
    } else {
      this.desktopSessionManager.restore().catch((error) => {
        gatewayLog.warn(
          "desktop-auth",
          `Session restore failed: ${error instanceof Error ? error.message : String(error)}`
        );
      });
    }
    this.managedOnboarding.markBootReadyForOnboarding();
    void this.managedOnboarding.drainQueuedOnboardingHandoffs();
    void this.managedOnboarding.processCanonicalOnboardingHandoff("cold-start");
    void this.managedOnboarding.maybeShowOnboardingPopup();

    void this.seedPreviousSessionLogTail();
    deleteRetiredStoreFiles(app.getPath("userData"), (message) =>
      gatewayLog.warn("retired-store-files", message)
    );
    deleteRetiredHomeFiles(app.getPath("home"), (message) =>
      gatewayLog.warn("retired-store-files", message)
    );
    this.schedulePostInitialWindowBootTasks();
    this.startSyncLanesAtBoot();

    this.costReconciliation.start();

    try {
      await this.server.start();
      const configuredOrigins = {
        apiOrigin: this.settingsStore.getApiOrigin(),
        webAppOrigin: this.settingsStore.getWebAppOrigin(),
      };
      this.refreshTrayState(
        `Serving on localhost:${this.server.getActivePort()} | api=${configuredOrigins.apiOrigin} web=${configuredOrigins.webAppOrigin}`
      );
      if (this.goldenMode) {
        this.cloudStatus = {
          state: "disabled",
          reason: "Golden mode: cloud sync disabled",
        };
      } else if (this.cloudConnectionEnabled) {
        this.scheduleCloudRegistrationStartAfterInitialUi();
      } else {
        this.cloudStatus = CLOUD_DISABLED_BY_USER_STATUS;
      }
      this.updateLane.startChecks();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "unknown startup error";
      this.tray.setState("error", `Desktop startup failed: ${message}`);
      throw error;
    }
  }

  showWindow(intent: WindowShowIntent = WindowShowIntent.UserRequested): void {
    this.desktopWindow.init();
    this.desktopWindow.show(intent);
  }

  private async seedPreviousSessionLogTail(): Promise<void> {
    try {
      const previousLogEntries = await readPreviousSessionLogTail(200);
      gatewayLog.seedPreviousSessionEntries(previousLogEntries);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "unknown log tail error";
      gatewayLog.warn(
        "persistent-log",
        `Unable to seed previous log tail: ${message}`
      );
    }
  }

  private schedulePostInitialWindowBootTasks(): void {
    let started = false;
    const start = async (): Promise<void> => {
      if (started || this.shuttingDown) {
        return;
      }

      started = true;
      await yieldToMainLoop();
      if (this.shuttingDown) {
        return;
      }

      void this.startAgentCapture().catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        gatewayLog.warn(
          "agent-monitor",
          `Agent Monitor capture failed after boot: ${message}`
        );
      });
      this.sessionLimitsBoot ??= new SessionLimitsBoot({
        isGoldenMode: () => this.goldenMode !== null,
        isUsageCaptureEnabled: () =>
          this.sessionLimitsGate.isUsageCaptureEnabled(),
      });
      this.sessionLimitsGate.reconcile().catch(() => undefined);
    };

    scheduleAfterBootAdmission(
      () => this.desktopWindow.whenInitiallyShown(),
      start
    );
  }

  private startSyncLanesAtBoot(): void {
    this.startAgentSessionSync({});
  }

  private startAgentSessionSync(options: {
    historicalBackfill?: boolean;
  }): void {
    if (this.shuttingDown) {
      return;
    }
    startDesktopSyncLanes(this.syncLanes, options);
    this.transcriptSync?.start();
  }

  private scheduleCloudRegistrationStartAfterInitialUi(): void {
    if (this.goldenMode) {
      return;
    }
    void this.cloudRegistrationStartup
      .startAfterInitialUi({
        isCloudConnectionEnabled: () => this.cloudConnectionEnabled,
        isShuttingDown: () => this.shuttingDown,
        startCloudRegistration: () => this.cloudRegistration.restart(),
        waitForWindowReveal: () => this.desktopWindow.whenInitiallyShown(),
        waitForInitialUi: () =>
          this.rendererGates.waitForDashboardReadinessBeforeCloudSocket(),
        yieldToMainLoop,
      })
      .catch(logCloudRegistrationStartupFailure);
  }

  async handleActivate(): Promise<void> {
    this.showWindow(WindowShowIntent.AppActivated);
    await this.managedOnboarding.processCanonicalOnboardingHandoff("activate");
  }

  private getActiveGatewayId(): string {
    return resolveActiveGatewayId(
      this.settingsStore,
      this.desktopSessionManager.getState().status,
      this.desktopSessionStore.hasSession(),
      this.gatewayIdentity.currentSync()
    );
  }

  private isDesktopSetupComplete(): boolean {
    return isDesktopSetupCompleteFromState({
      onboardingCompleted: this.settingsStore.getOnboardingCompleted(),
      sandboxBaseDirectory: this.settingsStore.getSandboxBaseDirectory(),
      hasApiKey: this.apiKeyStore.getApiKey() !== null,
    });
  }

  private readonly getCloudReadComputeTargetId = (): string | null =>
    this.sessionSyncIdentity.cloudReadComputeTargetId(
      this.settingsStore.getActiveConfig()
    );

  private onlineComputeTargetId(): string | null {
    return this.sessionSyncIdentity.onlineComputeTargetId();
  }

  private updaterComputeTargetId(): string | null {
    return this.sessionSyncIdentity.authenticatedComputeTargetId();
  }

  private readonly syncEgressGate = createSyncEgressGateAdapter({
    getConsentRecord: () => this.settingsStore.getSyncConsentRecord(),
    getSessionOrganizationId: () =>
      this.desktopSessionManager.getState().organizationId,
  });

  private wireAuthSessionSubscriptions(): void {
    this.authSessionLaneRecovery = wireAuthSessionLaneRecovery({
      isShuttingDown: () => this.shuttingDown,
      getAccountIdentity: () => this.desktopSessionManager.getIdentity(),
      laneKicks: createAuthSessionLaneKicks({
        agentSessionSync: this.agentSessionSync,
        getTranscriptSync: () => this.transcriptSync,
      }),
    });
    this.desktopSessionManager.subscribe(() => {
      this.authSessionLaneRecovery?.onAuthSessionChange();
      this.agentSessionSync.refresh();
      this.observabilityLaneRouter.resetForSession();
    });
  }

  private createTranscriptSyncService(): TranscriptSyncService {
    return syncLaneFactories.createTranscriptSyncLane({
      userDataPath: app.getPath("userData"),
      desktopSessionManager: this.desktopSessionManager,
      settings: this.settingsStore,
      syncEgressGate: this.syncEgressGate,
      getAgentDashboardRuntime: () => this.agentDashboardDesignSystem,
      getComputeTargetId: () =>
        identityBoundComputeTargetId(
          this.onlineComputeTargetId(),
          this.sessionSyncIdentity.computeTargetId()
        ),
    });
  }

  private readonly coachingPacks = createCoachingPackController({
    getFlag: (key) => this.settingsStore.getFlag(key),
    getUserDataDir: () => app.getPath("userData"),
  });

  private getAgentMonitorUrl(): string | null {
    return this.agentDashboardDesignSystem?.getUrl() ?? null;
  }

  private isAgentMonitorReady(): boolean {
    return this.agentDashboardDesignSystem?.isReady() ?? false;
  }

  private isLocalSessionSourceReady(): boolean {
    return this.agentDashboardDesignSystem !== null;
  }

  private getLocalSessionSourceStatus() {
    if (this.isLocalSessionSourceReady()) {
      return LOCAL_SESSION_SOURCE_STATUSES.ready;
    }
    if (this.agentMonitorFailed) {
      return LOCAL_SESSION_SOURCE_STATUSES.unavailable;
    }
    return LOCAL_SESSION_SOURCE_STATUSES.starting;
  }

  private async loadAgentDashboardMeteredUsageRows(): Promise<
    MeteredUsageRow[]
  > {
    const cutoffIso = reconciliationCutoffIso(new Date());
    return await Promise.resolve(
      this.agentDashboardDesignSystem?.loadMeteredUsageRows(cutoffIso) ?? []
    );
  }

  private async ensureAgentDashboardDesignSystemRuntime(): Promise<AgentDashboardDesignSystemRuntime | null> {
    if (this.agentMonitorFailed) {
      return null;
    }
    if (!this.agentDashboardDesignSystem) {
      const result = await bootstrapAgentDashboardRuntime({
        userDataPath: app.getPath("userData"),
        notifyAgentMonitorFailure: showAgentMonitorFailureNotification,
        onSessionMeshHookEvent: (event) => this.sessionMesh.handle(event),
        onSessionMeshReady: () => this.sessionMesh.start(),
        observeSyncBatch: this.computeTargetLinkBlock.observeSyncBatch,
        goldenMode: this.goldenMode,
        desktopWindow: this.desktopWindow,
        rendererGates: this.rendererGates,
        settingsStore: this.settingsStore,
        appOtelRuntime: this.appOtelRuntime,
        agentSessionSync: this.agentSessionSync,
        agentComponentInvocationSync: this.agentComponentInvocationSync,
        getTranscriptSync: () => this.transcriptSync,
        getApiKey: () => this.apiKeyStore.getApiKey(),
        getAccessToken: () => this.desktopSessionManager.getAccessToken(),
        getAccountAdmission: () => this.currentAccountAdmission(),
        isDesktopSessionSignedOut: () =>
          this.desktopSessionManager.isSignedOut(),
        getApiOrigin: () => this.settingsStore.getApiOrigin(),
        getCloudReadComputeTargetId: this.getCloudReadComputeTargetId,
        getSyncComputeTargetId: () =>
          this.sessionSyncIdentity.computeTargetId(),
        getUserIdentity: () => this.apiKeyIdentityResolver.resolve(),
        subscribeUserIdentityChanged: createUserIdentityChangeSubscription({
          apiKeyStore: this.apiKeyStore,
          identityResolver: this.apiKeyIdentityResolver,
        }),
        notifySessionTerminal: (notice) => this.notifySessionTerminal(notice),
        onTerminalFailure: (reason) => {
          showAgentMonitorFailureNotification(reason);
          this.agentMonitorFailed = true;
          this.agentMonitorFailureReason = reason;
          this.refreshTrayState();
        },
        refreshTrayState: () => this.refreshTrayState(),
        setAgentMonitorRuntimeStatus: (status) => {
          this.agentMonitorRuntimeStatus = status;
        },
        setAgentMonitorFailed: (reason) => {
          this.agentMonitorFailed = true;
          this.agentMonitorFailureReason = reason;
        },
        registerDisabledAgentDashboardDbIpcHandlers: () =>
          this.registerDisabledAgentDashboardDbIpcHandlers(),
        clearDisabledAgentDashboardDbIpcRegistered: () => {
          this.disabledAgentDashboardDbIpcRegistered = false;
        },
        configureOrgDirectoryPersistence: () => wireOrgDirectoryPersistence(),
        isShuttingDown: () => this.shuttingDown,
      });
      if (!result.ok) {
        return null;
      }
      this.agentDashboardDesignSystem = result.runtime;
      this.agentDashboardDesignSystem.registerIpcHandlers();
    }
    return this.agentDashboardDesignSystem;
  }

  private async startAgentCapture(): Promise<void> {
    const runtime = await this.ensureAgentDashboardDesignSystemRuntime();
    if (!runtime) {
      return;
    }
    await this.rendererGates.waitForInitialDashboardDataServedOrTimeout(
      "agent capture startup"
    );
    await this.rendererGates.waitForInitialRendererLiveDbIdleOrTimeout(
      "agent capture startup"
    );
    await this.rendererGates.waitForRendererBackgroundSlot();
    if (this.shuttingDown) {
      return;
    }
    if (!this.goldenMode) {
      syncAgentMonitorHooksOnBoot();
    }
    await this.rendererGates.waitForRendererBackgroundSlot();
    if (this.shuttingDown) {
      return;
    }
    this.sessionAnalysisConsent.startCollectorsWhenAgreed(runtime);
  }

  private async stopAgentCapture(
    options: { closeDesignSystem?: boolean } = {}
  ): Promise<void> {
    this.sessionMesh.stop();
    await this.agentDashboardDesignSystem?.stop();
    stopDesktopSyncLanes(this.syncLanes);
    this.transcriptSync?.stop();
    this.sessionAnalysisConsent.dispose();
    this.sessionLimitsGate.dispose();
    this.sessionLimitsBoot?.stop();
    if (options.closeDesignSystem && this.agentDashboardDesignSystem) {
      await this.agentDashboardDesignSystem.close();
      this.agentDashboardDesignSystem = null;
      this.registerDisabledAgentDashboardDbIpcHandlers();
    }
  }

  private registerDisabledAgentDashboardDbIpcHandlers(): void {
    if (this.disabledAgentDashboardDbIpcRegistered) {
      return;
    }

    this.disabledAgentDashboardDbIpcRegistered = true;
    installDisabledAgentDashboardDbIpcHandlers(ipcMain);
  }

  private unregisterDisabledAgentDashboardDbIpcHandlers(): void {
    if (!this.disabledAgentDashboardDbIpcRegistered) {
      return;
    }

    for (const channel of [
      ...DESIGN_SYSTEM_DB_IPC_CHANNELS,
      ...SHARED_AGENT_SESSIONS_IPC_CHANNEL_LIST,
      ...SHARED_BRANCHES_IPC_CHANNEL_LIST,
    ]) {
      ipcMain.removeHandler(channel);
    }
    this.disabledAgentDashboardDbIpcRegistered = false;
  }

  openClaudeDashboard(): void {
    this.desktopWindow.showRoute("sessions");
  }

  private setPackagedUpdateState(patch: Partial<PackagedUpdateState>): void {
    this.packagedUpdateState = mergePackagedUpdateState(
      this.packagedUpdateState,
      patch
    );
  }

  private getPackagedUpdateStatusPayload(): PackagedUpdateStatusPayload {
    return toPackagedUpdateStatusPayload(this.packagedUpdateState);
  }

  private notifyPackagedUpdateStatus(): void {
    this.desktopWindow.sendToRenderer(
      DesktopRendererEventChannel.UpdateStatus,
      this.getPackagedUpdateStatusPayload()
    );
  }

  setQuitting(): void {
    this.desktopWindow.setQuitting();
  }

  isApplyingUpdate(): boolean {
    return this.applyingDownloadedUpdate;
  }

  finishUpdateInstall(): void {
    finishPackagedUpdateInstall({
      isFakeFeedActive: () => isFakeUpdateFeedActive(app.isPackaged),
      quit: () => app.quit(),
      log: (message) => gatewayLog.info("auto-update", message),
    });
  }

  private guardUpdateDownload(
    result: Awaited<ReturnType<typeof autoUpdater.checkForUpdates>>
  ): void {
    guardUpdateDownloadPromise(result, (message) =>
      gatewayLog.debug("auto-update", message)
    );
  }

  reportShutdownFailure(
    input: Omit<DesktopShutdownDiagnostics, "duringUpdate">
  ): void {
    reportDesktopShutdownFailure(input, this.applyingDownloadedUpdate);
  }

  async shutdown(): Promise<ShutdownResult> {
    if (this.shuttingDown) {
      return "clean";
    }
    this.shuttingDown = true;
    return await runDesktopApplicationShutdown({
      getAgentDashboardRuntime: () => this.agentDashboardDesignSystem,
      releaseSignIn: () => this.desktopSessionManager.releaseSignIn(),
      disposeAuthSessionLaneRecovery: () => {
        this.authSessionLaneRecovery = null;
      },
      stopAgentCapture: () => this.stopAgentCapture(),
      costReconciliation: this.costReconciliation,
      transcriptSync: this.transcriptSync,
      appLifecycleTelemetry: this.appLifecycleTelemetry,
      appOtelRuntime: this.appOtelRuntime,
      updateTelemetry: this.updateTelemetry,
      getUpdateRestartTargetVersion: () =>
        resolveUpdateRestartTargetVersion({
          applyingUpdate: this.applyingDownloadedUpdate,
          autoInstallOnAppQuit: autoUpdater.autoInstallOnAppQuit,
          currentVersion: app.getVersion(),
          state: this.packagedUpdateState,
        }),
      unregisterDisabledAgentDashboardDbIpcHandlers: () =>
        this.unregisterDisabledAgentDashboardDbIpcHandlers(),
      getUpdateCheckTimer: () => this.updateCheckTimer,
      clearUpdateCheckTimer: () => {
        clearInterval(this.updateCheckTimer ?? undefined);
        this.updateCheckTimer = null;
      },
      cloudRegistration: this.cloudRegistration,
      realtimeHost: this.realtimeHost,
      server: this.server,
      desktopWindow: this.desktopWindow,
      tray: this.tray,
      isApplyingUpdate: () => this.applyingDownloadedUpdate,
      log: (message) => gatewayLog.info("shutdown", message),
      logWarning: (tag, message) => gatewayLog.warn(tag, message),
    }).finally(() => this.observabilityLaneRouter.dispose());
  }

  private async probeGatewayAlive(): Promise<boolean> {
    if (!this.server.isAlive()) {
      return false;
    }
    try {
      const response = await fetch(
        `http://127.0.0.1:${this.server.getActivePort()}/health`,
        { signal: AbortSignal.timeout(2000) }
      );
      return response.ok;
    } catch {
      return false;
    }
  }

  private applyCloudConnectionDisabledState(): void {
    this.cloudStatus = CLOUD_DISABLED_BY_USER_STATUS;
    refreshDesktopSyncWriteLanes(this.syncLanes);
    this.refreshTrayState();
  }

  private onCloudRegistrationStatus(status: CloudSocketStatus): void {
    if (!this.cloudConnectionEnabled) {
      this.applyCloudConnectionDisabledState();
      return;
    }

    this.cloudStatus = status;
    refreshDesktopSyncWriteLanes(this.syncLanes);

    if (status.state === "online") {
      this.credentialStore.persistManagedMetadata(
        this.sessionSyncIdentity.remember(status)
      );
      this.refreshTrayState(
        `Serving on localhost:${this.server.getActivePort()} | cloud: online (${status.targetId})`
      );
      void this.recovery.onCloudOnline();
      this.connectionLifecycle.reportOnline(status.targetId);
      this.observabilityLaneRouter.refreshAnalyticsReadiness();
      return;
    }

    if (status.state === "degraded") {
      this.connectionLifecycle.reportDegraded(status.error);
      this.refreshTrayState(
        `Serving on localhost:${this.server.getActivePort()} | cloud degraded: ${status.error}`
      );
      return;
    }

    this.refreshTrayState();
  }

  private setCloudConnectionEnabled(enabled: boolean): void {
    setCloudConnectionEnabled(enabled, {
      isGoldenMode: () => this.goldenMode !== null,
      isEnabled: () => this.cloudConnectionEnabled,
      invalidateStartup: () => this.cloudRegistrationStartup.invalidate(),
      recordEnabled: (next) => {
        this.cloudConnectionEnabled = next;
        this.settingsStore.setCloudConnectionEnabled(next);
      },
      stop: () => this.cloudRegistration.stop(),
      forgetIdentity: () => this.sessionSyncIdentity.forget(),
      applyDisabledState: () => this.applyCloudConnectionDisabledState(),
      applyIdleState: () => {
        this.cloudStatus = { state: "idle" };
        refreshDesktopSyncWriteLanes(this.syncLanes);
        this.refreshTrayState();
      },
      restart: () => this.cloudRegistration.restart(),
    });
  }

  private applyDataSyncLevel(level: DataSyncLevel): void {
    applyDataSyncLevel(level, {
      hasTranscriptSyncLane: () => this.transcriptSync !== null,
      isGoldenMode: () => this.goldenMode !== null,
      isShuttingDown: () => this.shuttingDown,
      onLevelRecorded: () => this.sessionAnalysisConsent.reconcile(),
      setCloudConnectionEnabled: (enabled) =>
        this.setCloudConnectionEnabled(enabled),
      setDataSyncLevel: (next) => this.settingsStore.setDataSyncLevel(next),
      setPersistedCloudConnectionEnabled: (enabled) =>
        this.settingsStore.setCloudConnectionEnabled(enabled),
      startTranscriptSyncLane: () => {
        this.transcriptSync = this.createTranscriptSyncService();
        this.transcriptSync.start();
      },
    });
  }

  private restartCloudRegistration(): void {
    if (this.goldenMode) {
      return;
    }
    this.cloudRegistrationStartup.invalidate();
    if (this.shuttingDown) {
      return;
    }
    if (!this.cloudConnectionEnabled) {
      return;
    }
    refreshDesktopSyncWriteLanes(this.syncLanes);
    this.cloudRegistration.restart();
  }

  private isProdOriginsOnly(): boolean {
    return process.env.CL_LOCAL_GATEWAY_PROD_ORIGINS_ONLY === "1";
  }

  private notifySessionTerminal(notice: SessionTerminalNotice): void {
    if (!this.settingsStore.getFlag("sessionCompletionNotifications")) {
      return;
    }
    showSessionTerminalNotification(this.desktopWindow, notice);
  }

  private refreshTrayState(explicitDetails?: string): void {
    refreshDesktopTrayState(
      {
        tray: this.tray,
        gatewayHealthy: this.recovery.gatewayHealthy,
        getActivePort: () => this.server.getActivePort(),
        agentMonitorFailed: this.agentMonitorFailed,
        agentMonitorFailureReason: this.agentMonitorFailureReason,
        cloudStatus: this.cloudStatus,
      },
      explicitDetails
    );
  }

  private checkForUpdate(): Promise<DevUpdateCheckResult> {
    return checkForDevUpdate(this.repoRoot());
  }

  private repoRoot(): string {
    return path.resolve(__dirname, "../../../..");
  }

  private async applyUpdate(): Promise<void> {
    await applyDevUpdate(this.repoRoot());
  }

  private registerIpcHandlers(): void {
    registerDesktopIpcHandlers({
      agentSessionSync: this.agentSessionSync,
      apiKeyStore: this.apiKeyStore,
      appOtelRuntime: this.appOtelRuntime,
      claudeCodeAnalytics: this.claudeCodeAnalytics,
      cloudRegistration: this.cloudRegistration,
      cloudRegistrationStartup: this.cloudRegistrationStartup,
      costReconciliation: this.costReconciliation,
      desktopSessionManager: this.desktopSessionManager,
      signOutDesktop: () =>
        coordinateDesktopSignOut(
          this.desktopSessionManager,
          this.managedOnboarding,
          this.signOutLoopCleanup
        ),
      desktopWindow: this.desktopWindow,
      docsHelp: this.docsHelp,
      gatewaySigningKeyStore: this.gatewaySigningKeyStore,
      getLegacyGatewayId: () => this.gatewayIdentity.currentSync(),
      managedOnboarding: this.managedOnboarding,
      recovery: this.recovery,
      realtimeHost: this.realtimeHost,
      rendererGates: this.rendererGates,
      server: this.server,
      settingsStore: this.settingsStore,
      syncBurndownReporter: this.syncBurndownReporter,
      telemetryOrgProvider: this.telemetryOrgProvider,
      applyBinaryPathPatch: (patch) =>
        this.applyBinaryPathPatchAndInvalidateCaches(patch),
      applyDataSyncLevel: (level) => this.applyDataSyncLevel(level),
      applyUpdate: () => this.applyUpdate(),
      attemptMoveToApplications: () =>
        this.updateBlockedController.attemptMoveToApplications(),
      canMoveBlockedUpdateToApplications: () =>
        this.updateBlockedController.canMoveBlockedUpdateToApplications(),
      checkForUpdate: () => this.checkForUpdate(),
      coachingPacksDir: () => this.coachingPacks.packsDir(),
      getActiveCoachingPackSeeded: () =>
        this.coachingPacks.getActivePackSeeded(),
      getAgentDashboardRuntime: () => this.agentDashboardDesignSystem,
      getAgentMonitorRuntimeStatus: () => this.agentMonitorRuntimeStatus,
      getAgentMonitorUrl: () => this.getAgentMonitorUrl(),
      getCloudConnectionEnabled: () => this.cloudConnectionEnabled,
      getCloudStatus: () => this.cloudStatus,
      getComputeTargetLinkBlock: () => this.computeTargetLinkBlock.read(),
      getConnectionSecurityStatus: () =>
        this.credentialStore.getConnectionSecurityStatus(),
      getLocalSessionSourceStatus: () => this.getLocalSessionSourceStatus(),
      getPackagedUpdateState: () => this.packagedUpdateState,
      getPackagedUpdateStatusPayload: () =>
        this.getPackagedUpdateStatusPayload(),
      refreshSyncWriteLanes: () => refreshDesktopSyncWriteLanes(this.syncLanes),
      getTranscriptComputeTargetId: () => this.onlineComputeTargetId(),
      getAuthenticatedComputeTargetId: () => this.updaterComputeTargetId(),
      getTranscriptSync: () => this.transcriptSync,
      guardUpdateDownload: (result) => this.guardUpdateDownload(result),
      updateTelemetry: this.updateTelemetry,
      isAgentCoachingTipsEnabled: () => this.coachingPacks.isTipsEnabled(),
      isAgentMonitorReady: () => this.isAgentMonitorReady(),
      isCoachingPacksEnabled: () => this.coachingPacks.isPacksEnabled(),
      isGoldenMode: () => this.goldenMode !== null,
      isLocalSessionSourceReady: () => this.isLocalSessionSourceReady(),
      isPlanExtractionEnabled: () =>
        this.settingsStore.getPlanExtractionEnabled(),
      isShuttingDown: () => this.shuttingDown,
      notifyInitialRendererLiveDbIdle: () =>
        this.rendererGates.notifyInitialRendererLiveDbIdle(),
      notifyPackagedUpdateStatus: () => this.notifyPackagedUpdateStatus(),
      notifyRendererUserInput: () =>
        this.rendererGates.notifyRendererUserInput(),
      onSessionAnalysisAgreed: () => this.sessionAnalysisConsent.reconcile(),
      openClaudeDashboard: () => this.openClaudeDashboard(),
      persistActiveProfileKey: (apiKey, provenance) =>
        this.credentialStore.persistActiveProfileKey(apiKey, provenance),
      refreshTrayState: (explicitDetails) =>
        this.refreshTrayState(explicitDetails),
      restartCloudRegistration: () => this.restartCloudRegistration(),
      restartCollectors: () =>
        this.sessionAnalysisConsent.restartCollectorsIfAgreed(() =>
          this.agentDashboardDesignSystem?.restartCollectors()
        ),
      setApplyingDownloadedUpdate: (value) => {
        this.applyingDownloadedUpdate = value;
      },
      setCloudConnectionEnabled: (enabled) =>
        this.setCloudConnectionEnabled(enabled),
      setPackagedUpdateState: (patch) => this.setPackagedUpdateState(patch),
      transcriptStateDir: () =>
        resolveDesktopTranscriptStateDir(app.getPath("userData")),
      yieldToMainLoop: () => yieldToMainLoop(),
    });
  }

  private signDesktopRequest(
    request: DesktopPopSigningRequest
  ): DesktopPopHeaders | null {
    return signDesktopRequestWithStoredKey({
      request,
      gatewayId: this.getActiveGatewayId(),
      loadKeyPair: (gatewayId) => this.gatewaySigningKeyStore.load(gatewayId),
    });
  }

  private reportBootstrapClaimDiagnostic(
    diagnostic: BootstrapClaimDiagnostic
  ): void {
    gatewayLog.warn(
      "desktop-pop",
      `PoP unavailable for ${diagnostic.surface}; routing to manual USER_CREATED setup (${diagnostic.reason})`
    );
    Observability.desktopPopUnavailable(diagnostic.surface, diagnostic.reason);
  }

  private reportDesktopPopUnavailable(surface: string, reason: string): void {
    Observability.desktopPopUnavailable(surface, reason);
  }

  private applyBinaryPathPatchAndInvalidateCaches(
    patch: BinaryPathPatch
  ): Partial<Record<CliBinaryTool, string>> {
    return applyBinaryPathOverride(this.settingsStore, patch);
  }

  private currentAccountAdmission() {
    return this.settingsStore.getSignOutCleanupState().isPending()
      ? null
      : this.desktopSessionManager.getAccountAdmission();
  }
}
