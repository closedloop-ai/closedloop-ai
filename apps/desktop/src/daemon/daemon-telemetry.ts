import type { SessionSyncIdentityAdapter } from "../main/agent-sync/retained-compute-target-identity.js";
import { createObservabilityLaneRouter } from "../main/cloud/observability-lane-router.js";
import { gatewayLog } from "../main/logging/gateway-logger.js";
import type { SettingsStore } from "../main/settings/settings-store.js";
import { createApiOtlpTelemetryTransport } from "../main/telemetry/api-otlp-telemetry-transport.js";
import {
  createDesktopOtelRuntime,
  type DesktopOtelRuntime,
} from "../main/telemetry/app-otel-runtime.js";
import {
  DesktopAppOperatingMode,
  shutdownDesktopOtelRuntime,
  startDesktopOtelRuntimeForBoot,
} from "../main/telemetry/app-otel-runtime-lifecycle.js";
import { resolveDesktopTelemetryEgressEnabled } from "../main/telemetry/desktop-telemetry-egress.js";
import { Observability } from "../main/telemetry/observability.js";
import { processExceptionTelemetryBridge } from "../main/telemetry/process-exception-telemetry-bridge.js";
import { setDesktopClientAttributionResolver } from "../main/util/desktop-client-attribution-provider.js";
import { BUILD_APP_VERSION } from "../shared/build-info.js";
import type { DaemonSessionRuntime } from "./daemon-session-runtime.js";

const TELEMETRY_FLUSH_TIMEOUT_MS = 2000;

export type DaemonTelemetry = {
  appOtelRuntime: DesktopOtelRuntime;
  resetForSession(): void;
  stop(): Promise<void>;
};

export function startDaemonTelemetry(input: {
  settings: SettingsStore;
  session: DaemonSessionRuntime;
  sessionSyncIdentity: SessionSyncIdentityAdapter;
  getNodeUuid: () => string;
  isPackaged: boolean;
}): DaemonTelemetry {
  const { settings, session, sessionSyncIdentity, getNodeUuid } = input;
  const { manager } = session;
  const getOperatingMode = () => DesktopAppOperatingMode.Multiplayer;
  setDesktopClientAttributionResolver(() => ({
    installationId: getNodeUuid(),
    clientVersion: BUILD_APP_VERSION,
  }));
  const egressEnabled = resolveDesktopTelemetryEgressEnabled({
    isPackaged: input.isPackaged,
    env: process.env,
  });
  const appOtelRuntime = createDesktopOtelRuntime({
    appVersion: BUILD_APP_VERSION,
    env: process.env,
    getAppInstallationId: getNodeUuid,
    getDeviceId: getNodeUuid,
    getOperatingMode,
    getOrganizationId: () => manager.getIdentity()?.organizationId ?? undefined,
    isPackaged: input.isPackaged,
    telemetryTransport: egressEnabled
      ? createApiOtlpTelemetryTransport({
          getApiOrigin: () => settings.getApiOrigin(),
        })
      : undefined,
  });
  processExceptionTelemetryBridge.bindRuntime(appOtelRuntime);
  const router = createObservabilityLaneRouter({
    getIdentity: () => manager.getIdentity(),
    getAppVersion: () => BUILD_APP_VERSION,
    getAccessToken: session.credentials.getAccessToken,
    getApiOrigin: session.credentials.getApiOrigin,
    getPluginVersion: () => BUILD_APP_VERSION,
    onUnauthorized: () => manager.invalidateAccessToken(),
    ...sessionSyncIdentity.observabilityLaneIdentity(),
    getAuthStatus: () => manager.getState().status,
    getNodeUuid,
    isSinglePlayerInstall: () => false,
    isPreAuthSendEnabled: () => false,
  });
  Observability.init({
    telemetrySend: router.sendTelemetry,
    telemetryFlush: router.flushTelemetry,
    analytics: { send: router.sendAnalytics, flush: router.flushAnalytics },
    desktopClientVersion: BUILD_APP_VERSION,
    deviceId: getNodeUuid(),
  });
  const logWarning = (scope: string, message: string) =>
    gatewayLog.warn(scope, message);
  startDesktopOtelRuntimeForBoot({
    runtime: appOtelRuntime,
    logWarning,
  }).catch(() => undefined);
  return {
    appOtelRuntime,
    resetForSession: () => router.resetForSession(),
    stop: async () => {
      await router.flushTelemetry({ timeoutMs: TELEMETRY_FLUSH_TIMEOUT_MS });
      await router.flushAnalytics({ timeoutMs: TELEMETRY_FLUSH_TIMEOUT_MS });
      router.dispose();
      await shutdownDesktopOtelRuntime({ runtime: appOtelRuntime, logWarning });
    },
  };
}
