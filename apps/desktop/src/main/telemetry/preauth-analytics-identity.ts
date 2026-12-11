import { app } from "electron";
import type { DesktopAuthStatus } from "../../shared/contracts.js";
import { DesktopAppOperatingMode } from "./app-otel-runtime-lifecycle.js";
import { resolveDesktopTelemetryEgressEnabled } from "./desktop-telemetry-egress.js";

export function createPreAuthAnalyticsIdentityReads(sources: {
  getAuthStatus: () => DesktopAuthStatus;
  getNodeUuid: () => string;
  getOperatingMode: () => DesktopAppOperatingMode;
}): {
  getAuthStatus: () => DesktopAuthStatus;
  getNodeUuid: () => string;
  isSinglePlayerInstall: () => boolean;
  isPreAuthSendEnabled: () => boolean;
} {
  const preAuthSendEnabled = resolveDesktopTelemetryEgressEnabled({
    isPackaged: app.isPackaged,
    env: process.env,
  });
  return {
    getAuthStatus: sources.getAuthStatus,
    getNodeUuid: sources.getNodeUuid,
    isSinglePlayerInstall: () =>
      sources.getOperatingMode() === DesktopAppOperatingMode.SinglePlayer,
    isPreAuthSendEnabled: () => preAuthSendEnabled,
  };
}
