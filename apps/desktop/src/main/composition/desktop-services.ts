import {
  app,
  dialog,
  ipcMain,
  session,
  shell,
  type WebContents,
} from "electron";
import type { AgentMonitorRuntimeStatusKind } from "../../shared/agent-monitor-status.js";
import {
  BUILD_APP_VERSION,
  BUILD_COMMIT_HASH,
} from "../../shared/build-info.js";
import type { DesktopAuthState } from "../../shared/contracts.js";
import { DesktopAuthStatus } from "../../shared/contracts.js";
import { DesktopDevModeIpcChannel } from "../../shared/desktop-dev-mode-channel.js";
import {
  DESKTOP_LOCAL_SESSION_AUTHORED_PR_GATE_FEATURE_FLAG_KEY,
  DESKTOP_THREAD_VIEWERSHIP_SIGNAL_FEATURE_FLAG_KEY,
} from "../../shared/feature-flags-labs-detail.js";
import { installApplicationMenu } from "../app-menu.js";
import { createFeatureFlagAccountBoundary } from "../auth/desktop-feature-flag-account-boundary.js";
import {
  createDesktopMainFeatureFlagAssignmentStore,
  publishDesktopMainFeatureFlagAssignmentStore,
} from "../auth/desktop-feature-flag-assignment.js";
import {
  createDesktopMainDevMode,
  publishDesktopMainDevMode,
} from "../auth/desktop-feature-flag-dev-mode.js";
import {
  fetchDesktopFeatureFlags,
  publishAnonymousDesktopFeatureFlagsSource,
} from "../auth/desktop-feature-flags-client.js";
import { fetchDesktopIdentity } from "../auth/desktop-identity-client.js";
import type {
  DesktopPopHeaders,
  DesktopPopSigningRequest,
} from "../auth/desktop-pop.js";
import {
  createDesktopReplayRecordingFence,
  installDesktopReplayRequestAuth,
} from "../auth/desktop-replay-request-auth.js";
import {
  createAuthFailureTelemetry,
  type DesktopAuthFailureEventInput,
} from "../cloud/auth-failure-telemetry.js";
import { GatewaySigningKeyStore } from "../command-signing/gateway-signing-key-store.js";
import {
  createAnthropicAdminKeyStore,
  createOpenAiAdminKeyStore,
} from "../cost/admin-key-store.js";
import { ClaudeCodeAnalyticsService } from "../cost/claude-code-analytics-service.js";
import { CostReconciliationService } from "../cost/cost-reconciliation-service.js";
import { ReconciliationStore } from "../cost/reconciliation-store.js";
import type { MeteredUsageRow } from "../cost/reconciliation-worker.js";
import { DESKTOP_EXISTING_USER_RESOLUTION_CHANGED_CHANNEL } from "../ipc/desktop-existing-user-ipc.js";
import { registerDesktopReplayRecordingIpcHandler } from "../ipc/desktop-replay-recording-ipc.js";
import type { RendererReadinessGates } from "../lifecycle/renderer-readiness-gates.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import { startDesktopParsePolicyController } from "../parse-policy/parse-policy-resolver.js";
import { DesktopRealtimeHost } from "../realtime/desktop-realtime-host.js";
import { fetchDesktopRealtimeToken } from "../realtime/desktop-realtime-token.js";
import type { DesktopAccountAdmission } from "../session/desktop-account-admission.js";
import { DesktopSessionManager } from "../session/desktop-session-manager.js";
import type { DesktopDeviceDescriptor } from "../session/desktop-session-manager-types.js";
import { DesktopSessionStore } from "../session/desktop-session-store.js";
import type { DesktopSignInAnalytics } from "../session/desktop-sign-in-analytics.js";
import { setLocalSessionAuthoredPrGateResolver } from "../session/local-session-pr-gate.js";
import { setThreadViewershipSignalResolver } from "../session/thread-viewership-gate.js";
import { ApiKeyStore } from "../settings/api-key-store.js";
import type { GoldenModeConfig } from "../settings/golden-mode.js";
import {
  normalizeAndValidateOrigin,
  normalizeWebAppOrigin,
} from "../settings/origin-policy.js";
import { SettingsStore } from "../settings/settings-store.js";
import {
  createApiOtlpTelemetryTransport,
  totalDroppedExports,
} from "../telemetry/api-otlp-telemetry-transport.js";
import {
  createDesktopOtelRuntime,
  type DesktopOtelRuntime,
} from "../telemetry/app-otel-runtime.js";
import {
  createDesktopAppLifecycleTelemetry,
  type DesktopAppLifecycleTelemetry,
  type DesktopAppOperatingMode,
} from "../telemetry/app-otel-runtime-lifecycle.js";
import { resolveDesktopTelemetryEgressEnabled } from "../telemetry/desktop-telemetry-egress.js";
import { genAiRequestTelemetry } from "../telemetry/gen-ai-request-telemetry.js";
import {
  Observability,
  type ObservabilityOptions,
  type ProductAnalyticsTransport,
} from "../telemetry/observability.js";
import { onboardingDiscardTelemetry } from "../telemetry/onboarding-discard-telemetry.js";
import { processExceptionTelemetryBridge } from "../telemetry/process-exception-telemetry-bridge.js";
import {
  createTelemetryOrgProvider,
  type TelemetryOrgProvider,
} from "../telemetry/telemetry-org-identity.js";
import {
  purgeTranscriptCache,
  resolveTranscriptCacheDir,
} from "../transcript/transcript-read-cache.js";
import { DesktopTray } from "../tray.js";
import { showUpToDateNotice } from "../update/up-to-date-notice.js";
import { resolveDesktopBuildCommit } from "../util/desktop-build-commit.js";
import { setDesktopClientAttributionResolver } from "../util/desktop-client-attribution-provider.js";
import { resolveDesktopServiceVersion } from "../util/desktop-service-version.js";
import { NodeUuidStore } from "../util/node-uuid-store.js";
import { DesktopWindow } from "../window.js";

export type DesktopApplicationOptions = {
  golden?: GoldenModeConfig | null;
};

export type DesktopServicesHost = {
  beginSignInAnalytics: () => DesktopSignInAnalytics | null;
  onRendererNavigationReady: () => void;
  checkForUpdatesNow: (onUpToDate: () => Promise<unknown>) => void;
  sendProductAnalytics: ProductAnalyticsTransport["send"];
  flushProductAnalytics: ProductAnalyticsTransport["flush"];
  sendDesktopTelemetry: ObservabilityOptions["telemetrySend"];
  flushDesktopTelemetry: (options: { timeoutMs: number }) => Promise<void>;
  getActiveGatewayId: () => string;
  getNodeUuidForTelemetry: () => string;
  getAppOperatingModeForTelemetry: () => DesktopAppOperatingMode;
  getAgentMonitorRuntimeStatusKindForTelemetry: () => AgentMonitorRuntimeStatusKind;
  signDesktopRequest: (
    request: DesktopPopSigningRequest
  ) => DesktopPopHeaders | null;
  resolveDesktopDeviceDescriptor: () => DesktopDeviceDescriptor;
  publishDesktopAuthState: (state: DesktopAuthState) => void;
  getDesktopAccountAdmission: () => DesktopAccountAdmission | null;
  onDesktopAccountChanged: (admission: DesktopAccountAdmission | null) => void;
  maybeAutoProvisionManagedKey: () => Promise<void>;
  loadAgentDashboardMeteredUsageRows: () => Promise<MeteredUsageRow[]>;
  rendererGates: RendererReadinessGates;
};

export type DesktopServices = {
  settingsStore: SettingsStore;
  apiKeyStore: ApiKeyStore;
  nodeUuidStore: NodeUuidStore;
  appOtelRuntime: DesktopOtelRuntime;
  reportAuthFailure: (input: DesktopAuthFailureEventInput) => void;
  telemetryOrgProvider: TelemetryOrgProvider;
  appLifecycleTelemetry: DesktopAppLifecycleTelemetry;
  gatewaySigningKeyStore: GatewaySigningKeyStore;
  desktopSessionStore: DesktopSessionStore;
  desktopSessionManager: DesktopSessionManager;
  realtimeHost: DesktopRealtimeHost;
  tray: DesktopTray;
  desktopWindow: DesktopWindow;
  costReconciliation: CostReconciliationService;
  claudeCodeAnalytics: ClaudeCodeAnalyticsService;
};

export function createDesktopApplicationServices(
  options: DesktopApplicationOptions | undefined,
  host: DesktopServicesHost
): DesktopServices {
  const desktopBuildVersion = resolveDesktopServiceVersion({
    buildVersion: BUILD_APP_VERSION,
    runtimeVersion: app.getVersion(),
    electronVersion: process.versions.electron,
    logWarning: (message) => gatewayLog.warn("otel", message),
  });
  const nodeUuidStore = new NodeUuidStore();
  Observability.init({
    telemetrySend: (event) => host.sendDesktopTelemetry(event),
    telemetryFlush: (options) => host.flushDesktopTelemetry(options),
    analytics: {
      send: (event) => host.sendProductAnalytics(event),
      flush: (options) => host.flushProductAnalytics(options),
    },
    desktopClientVersion: desktopBuildVersion,
    desktopBuildCommit: resolveDesktopBuildCommit(BUILD_COMMIT_HASH),
    deviceId: nodeUuidStore.getOrCreateNodeUuid(),
  });
  const settingsStore = new SettingsStore();
  setLocalSessionAuthoredPrGateResolver(() =>
    settingsStore.getFlag(
      DESKTOP_LOCAL_SESSION_AUTHORED_PR_GATE_FEATURE_FLAG_KEY
    )
  );
  setThreadViewershipSignalResolver(() =>
    settingsStore.getFlag(DESKTOP_THREAD_VIEWERSHIP_SIGNAL_FEATURE_FLAG_KEY)
  );
  const apiKeyStore = new ApiKeyStore();
  const telemetryOrgProvider = createTelemetryOrgProvider({
    apiKeyStore,
    getApiOrigin: () => settingsStore.getApiOrigin(),
  });
  const telemetryEgressEnabled = resolveDesktopTelemetryEgressEnabled({
    isPackaged: app.isPackaged,
    env: process.env,
  });
  const keylessTelemetryTransport = telemetryEgressEnabled
    ? createApiOtlpTelemetryTransport({
        getApiOrigin: () => settingsStore.getApiOrigin(),
      })
    : undefined;
  setDesktopClientAttributionResolver(() => ({
    installationId: host.getNodeUuidForTelemetry(),
    clientVersion: desktopBuildVersion,
  }));
  const appOtelRuntime = createDesktopOtelRuntime({
    appVersion: desktopBuildVersion,
    env: process.env,
    getAppInstallationId: () => host.getNodeUuidForTelemetry(),
    getDeviceId: () => host.getNodeUuidForTelemetry(),
    getOperatingMode: () => host.getAppOperatingModeForTelemetry(),
    getOrganizationId: () => telemetryOrgProvider.getOrganizationId(),
    isPackaged: app.isPackaged,
    telemetryTransport: keylessTelemetryTransport,
  });
  processExceptionTelemetryBridge.bindRuntime(appOtelRuntime);
  genAiRequestTelemetry.bindRuntime(appOtelRuntime);
  onboardingDiscardTelemetry.bindRuntime(appOtelRuntime);
  const authFailureTelemetry = createAuthFailureTelemetry({
    emit: (input) => appOtelRuntime.emitAuthFailureEvent(input),
    getDeliveryCounters: keylessTelemetryTransport
      ? () => {
          const diagnostics = keylessTelemetryTransport.getDiagnostics();
          return {
            sent: diagnostics.sent,
            dropped: totalDroppedExports(diagnostics),
          };
        }
      : undefined,
  });
  const appLifecycleTelemetry = createDesktopAppLifecycleTelemetry({
    runtime: appOtelRuntime,
    getOperatingMode: () => host.getAppOperatingModeForTelemetry(),
    getOrganizationId: () => telemetryOrgProvider.getOrganizationId(),
    getAgentMonitorRuntimeStatus: () =>
      host.getAgentMonitorRuntimeStatusKindForTelemetry(),
    getTelemetryExportCounts: keylessTelemetryTransport
      ? () => keylessTelemetryTransport.getDiagnostics()
      : undefined,
    logWarning: (tag, message) => gatewayLog.warn(tag, message),
  });
  const gatewaySigningKeyStore = new GatewaySigningKeyStore();
  const desktopSessionStore = new DesktopSessionStore();
  const golden = (options?.golden ?? null) !== null;
  const tray = new DesktopTray({ golden });
  const desktopWindow = new DesktopWindow({
    golden,
    waitForInitialRevealReadiness: () =>
      host.rendererGates.waitForInitialWindowRevealReadiness(),
    onRendererMounted: () => host.rendererGates.notifyRendererMounted(),
    onRendererReleased: () => host.rendererGates.resetRendererMounted(),
    onRendererNavigationReady: () => host.onRendererNavigationReady(),
  });
  app
    .whenReady()
    .then(() =>
      installApplicationMenu({
        appName: app.getName(),
        platform: process.platform,
        showWindow: () => desktopWindow.show(),
        checkForUpdates: () => host.checkForUpdatesNow(showMenuUpToDateNotice),
      })
    )
    .catch((error: unknown) => {
      gatewayLog.warn(
        "app-menu",
        `Application menu install failed: ${error instanceof Error ? error.message : String(error)}`
      );
    });
  const desktopSessionManager = new DesktopSessionManager({
    store: desktopSessionStore,
    beginSignInAnalytics: host.beginSignInAnalytics,
    popSigner: (request) => host.signDesktopRequest(request),
    resolveApiOrigin: () =>
      normalizeAndValidateOrigin(settingsStore.getApiOrigin()),
    resolveGatewayId: () => host.getActiveGatewayId(),
    browserSignIn: {
      resolveWebAppOrigin: () =>
        normalizeWebAppOrigin(settingsStore.getWebAppOrigin()),
      resolveDeviceDescriptor: () => host.resolveDesktopDeviceDescriptor(),
      openExternal: (url) => shell.openExternal(url),
    },
    existingUser: {
      hasApiKey: () => apiKeyStore.getStatus().hasApiKey,
      hasDismissedPrompt: () => apiKeyStore.hasDismissedSyncPrompt(),
      persistDismissal: () => apiKeyStore.dismissSyncPrompt(),
    },
    reportAuthFailure: (input) => authFailureTelemetry.report(input),
    logDiagnostic: (message) => gatewayLog.error("desktop-auth", message),
  });
  desktopSessionManager.subscribeExistingUserResolution((resolution) => {
    desktopWindow.sendToRenderer(
      DESKTOP_EXISTING_USER_RESOLUTION_CHANGED_CHANNEL,
      resolution
    );
  });
  const replayRecordingFence = createDesktopReplayRecordingFence(
    () => desktopSessionManager.isAuthenticated(),
    () => desktopSessionManager.getState().authGeneration
  );
  registerDesktopReplayRecordingIpcHandler(ipcMain, {
    isTrustedSender: (sender) =>
      desktopWindow.isTrustedSender(sender as WebContents),
    report: replayRecordingFence.report,
  });
  app
    .whenReady()
    .then(() =>
      installDesktopReplayRequestAuth({
        session: session.defaultSession,
        getAccessToken: (origin) =>
          desktopSessionManager.getAccessTokenIssuedBy(origin),
        resolveApiOrigin: () =>
          normalizeAndValidateOrigin(settingsStore.getApiOrigin()),
        isRecordingSignInCurrent: replayRecordingFence.isCurrent,
      })
    )
    .catch((error: unknown) => {
      gatewayLog.warn(
        "replay-request-auth",
        `Replay request auth install failed: ${error instanceof Error ? error.message : String(error)}`
      );
    });
  let lastTranscriptIdentityKey: string | null = null;
  const featureFlagAssignment = createDesktopMainFeatureFlagAssignmentStore({
    fetchAssignment: () =>
      fetchDesktopFeatureFlags({
        getAccessToken: () => desktopSessionManager.getAccessToken(),
        getApiOrigin: () => settingsStore.getApiOrigin(),
      }),
  });
  publishDesktopMainFeatureFlagAssignmentStore(featureFlagAssignment);
  const featureFlagDevMode = createDesktopMainDevMode({
    assignment: featureFlagAssignment,
    fetchIdentity: () =>
      fetchDesktopIdentity({
        getAccessToken: () => desktopSessionManager.getAccessToken(),
        getApiOrigin: () => settingsStore.getApiOrigin(),
      }),
  });
  publishDesktopMainDevMode(featureFlagDevMode);
  featureFlagDevMode.subscribeChecked(() => {
    desktopWindow.sendToRenderer(
      DesktopDevModeIpcChannel.CheckedFeatureFlagsChanged
    );
  });
  startDesktopParsePolicyController({
    settings: settingsStore,
    readOrganization: () =>
      desktopSessionManager.getAccountAdmission()?.organizationId ?? null,
  });
  publishAnonymousDesktopFeatureFlagsSource(
    telemetryEgressEnabled
      ? {
          getApiOrigin: () => settingsStore.getApiOrigin(),
          getNodeUuid: () => host.getNodeUuidForTelemetry(),
        }
      : null
  );
  const realtimeHost = new DesktopRealtimeHost({
    getAccountAdmission: () => host.getDesktopAccountAdmission(),
    clientVersion: desktopBuildVersion,
    fetchToken: () =>
      fetchDesktopRealtimeToken({
        getAccessToken: () => desktopSessionManager.getAccessToken(),
        getApiOrigin: () =>
          normalizeAndValidateOrigin(settingsStore.getApiOrigin()),
        onUnauthorized: (token) =>
          desktopSessionManager.invalidateAccessToken(token),
      }),
  });
  const followFeatureFlagAccountBoundary = createFeatureFlagAccountBoundary({
    assignment: featureFlagAssignment,
    devMode: featureFlagDevMode,
  });
  let lastCloudAdmissionKey: string | null = null;
  desktopSessionManager.subscribe((state) => {
    host.publishDesktopAuthState(state);
    const cloudAdmission = desktopSessionManager.getAccountAdmission();
    const cloudAdmissionKey = cloudAdmission
      ? `${cloudAdmission.organizationId}\u0000${cloudAdmission.userId}\u0000${cloudAdmission.generation}`
      : null;
    if (cloudAdmissionKey !== lastCloudAdmissionKey) {
      lastCloudAdmissionKey = cloudAdmissionKey;
      host.onDesktopAccountChanged(cloudAdmission);
    }
    followFeatureFlagAccountBoundary(state);
    const identityKey = state.userId
      ? `${state.userId}:${state.organizationId ?? ""}`
      : null;
    const identityChanged =
      identityKey === null ||
      (lastTranscriptIdentityKey !== null &&
        lastTranscriptIdentityKey !== identityKey);
    lastTranscriptIdentityKey = identityKey;
    if (identityChanged) {
      purgeTranscriptCache(
        resolveTranscriptCacheDir(app.getPath("userData"))
      ).catch(() => undefined);
    }
    if (state.status === DesktopAuthStatus.Authenticated) {
      host.maybeAutoProvisionManagedKey().catch(() => undefined);
    }
  });
  const anthropicKeyStore = createAnthropicAdminKeyStore();
  const costReconciliation = new CostReconciliationService({
    anthropicKeyStore,
    openaiKeyStore: createOpenAiAdminKeyStore(),
    store: new ReconciliationStore(),
    loadUsageRows: () => host.loadAgentDashboardMeteredUsageRows(),
    log: (message) => gatewayLog.info("cost-reconciliation", message),
  });
  const claudeCodeAnalytics = new ClaudeCodeAnalyticsService({
    anthropicKeyStore,
    log: (message) => gatewayLog.info("claude-code-analytics", message),
  });

  return {
    settingsStore,
    apiKeyStore,
    nodeUuidStore,
    appOtelRuntime,
    reportAuthFailure: (input) => authFailureTelemetry.report(input),
    telemetryOrgProvider,
    appLifecycleTelemetry,
    gatewaySigningKeyStore,
    desktopSessionStore,
    desktopSessionManager,
    realtimeHost,
    tray,
    desktopWindow,
    costReconciliation,
    claudeCodeAnalytics,
  };
}

function showMenuUpToDateNotice(): Promise<unknown> {
  return showUpToDateNotice({
    getVersion: () => app.getVersion(),
    showMessageBox: (options) => dialog.showMessageBox(options),
  });
}
