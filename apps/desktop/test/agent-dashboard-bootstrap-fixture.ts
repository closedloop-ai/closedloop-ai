import { vi } from "vitest";
import type { AgentDashboardRuntimeBootstrapDeps } from "../src/main/dashboard/agent-dashboard-runtime-bootstrap.js";
import {
  DB_HOST_EXITED_SIGNATURE,
  STORE_OPEN_TIMEOUT_SIGNATURE,
} from "../src/shared/transient-db-host-error.js";

type BootstrapDepsOverrides = {
  emitAppExceptionEvent?: ReturnType<typeof vi.fn>;
  configureOrgDirectoryPersistence?: () => Promise<void>;
  sleepBeforeStoreOpenRetry?: (ms: number) => Promise<void>;
  setAgentMonitorRuntimeStatus?: (status: unknown) => void;
  setAgentMonitorFailed?: (reason: string) => void;
  registerDisabledAgentDashboardDbIpcHandlers?: () => void;
  isShuttingDown?: () => boolean;
  refreshTrayState?: () => void;
};

export function storeOpenTimeoutError(deadlineMs = 600_000): Error {
  return new Error(
    `${DB_HOST_EXITED_SIGNATURE}: ${STORE_OPEN_TIMEOUT_SIGNATURE} ${deadlineMs}ms`
  );
}

export function bootstrapDeps(
  overrides: BootstrapDepsOverrides = {}
): AgentDashboardRuntimeBootstrapDeps {
  const noop = vi.fn();
  return {
    userDataPath: "/tmp/agent-dashboard-bootstrap-fixture",
    notifyAgentMonitorFailure: noop,
    goldenMode: null,
    desktopWindow: { getWindow: noop, isTrustedSender: noop },
    rendererGates: {
      whenInitialDashboardDataServed: noop,
      whenInitialDashboardBackgroundWorkAllowed: noop,
      waitForRendererBackgroundSlot: noop,
      hasRecentRendererRead: noop,
      notifyRendererDbRead: noop,
      notifyInitialDashboardDataServed: noop,
      notifyInitialCollectorImportComplete: noop,
    },
    settingsStore: {
      getDataSyncLevel: noop,
      getCollectorEnabledState: noop,
      getClaudeCodeOtelCaptureEnabled: noop,
    },
    appOtelRuntime: {
      emitAppExceptionEvent: overrides.emitAppExceptionEvent ?? noop,
      emitIpcPerfEvent: noop,
      emitImportHealthEvent: noop,
      emitSyncBatchEvent: noop,
    },
    agentSessionSync: {
      injectBackfillIds: noop,
      notifyLocalSessionActivity: noop,
    },
    getAuditService: noop,
    getTranscriptSync: () => null,
    getApiKey: () => null,
    getAccessToken: () => Promise.resolve(null),
    getSessionIdentity: () => null,
    invalidateAccessToken: noop,
    getApiOrigin: () => "https://example.invalid",
    getProfileId: () => "test",
    getCloudReadComputeTargetId: () => null,
    getSyncComputeTargetId: () => null,
    getUserIdentity: () => null,
    subscribeUserIdentityChanged: () => noop,
    notifySessionTerminal: noop,
    onTerminalFailure: noop,
    refreshTrayState: overrides.refreshTrayState ?? noop,
    setAgentMonitorRuntimeStatus:
      overrides.setAgentMonitorRuntimeStatus ?? noop,
    setAgentMonitorFailed: overrides.setAgentMonitorFailed ?? noop,
    registerDisabledAgentDashboardDbIpcHandlers:
      overrides.registerDisabledAgentDashboardDbIpcHandlers ?? noop,
    clearDisabledAgentDashboardDbIpcRegistered: noop,
    configureOrgDirectoryPersistence:
      overrides.configureOrgDirectoryPersistence ?? (() => Promise.resolve()),
    isShuttingDown: overrides.isShuttingDown ?? (() => false),
    ...(overrides.sleepBeforeStoreOpenRetry
      ? { sleepBeforeStoreOpenRetry: overrides.sleepBeforeStoreOpenRetry }
      : {}),
  } as unknown as AgentDashboardRuntimeBootstrapDeps;
}
