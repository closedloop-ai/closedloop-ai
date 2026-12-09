import { AppBootFailureOutcome } from "@closedloop-ai/telemetry-contract/app-boot-failure-kind";
import { AppExceptionOrigin } from "@closedloop-ai/telemetry-contract/app-exception-origin";
import type { AgentComponentInvocationSyncService } from "../main/agent-sync/agent-component-invocation-sync-service.js";
import type { AgentSessionSyncService } from "../main/agent-sync/agent-session-sync-service.js";
import type { SyncLaneBatchEmit } from "../main/agent-sync/sync-lane-cloud-health.js";
import {
  type AgentCaptureCore,
  createAgentCaptureCore,
} from "../main/dashboard/agent-capture-core.js";
import { buildAgentCaptureHostOptions } from "../main/dashboard/agent-capture-host-options.js";
import type { AgentCaptureCoreOptions } from "../main/dashboard/agent-dashboard-runtime-options.js";
import {
  buildAgentMonitorFailureStatus,
  buildMigrationFailureTelemetryError,
  classifyBootFailureKind,
} from "../main/lifecycle/migration-refusal.js";
import { gatewayLog } from "../main/logging/gateway-logger.js";
import { wireOrgDirectoryPersistence } from "../main/session/wire-org-directory-persistence.js";
import type { SettingsStore } from "../main/settings/settings-store.js";
import type { DesktopOtelRuntime } from "../main/telemetry/app-otel-runtime.js";
import type { TranscriptSyncService } from "../main/transcript-sync/transcript-sync-service.js";
import { sameUserIdentity } from "../main/util/user-identity.js";
import type { UtilityProcessForkFn } from "../main/utility-process/node-utility-process-fork.js";
import type { AgentMonitorRuntimeStatus } from "../shared/agent-monitor-status.js";
import {
  isStoreOpenTimeoutError,
  STORE_OPEN_RETRY_BACKOFF_MS,
} from "../shared/transient-db-host-error.js";
import type { DaemonCloudIdentity } from "./daemon-cloud.js";
import { DaemonCaptureState } from "./daemon-control-protocol.js";
import type { DaemonSessionRuntime } from "./daemon-session-runtime.js";

export type DaemonCaptureSlot = {
  core: AgentCaptureCore | null;
  state: DaemonCaptureState;
  reason?: string;
  collecting: boolean;
  importPaused: boolean;
};

export function createDaemonCaptureSlot(): DaemonCaptureSlot {
  return {
    core: null,
    state: DaemonCaptureState.Starting,
    collecting: false,
    importPaused: false,
  };
}

function buildCaptureOptions(input: {
  dataDir: string;
  session: DaemonSessionRuntime;
  settings: SettingsStore;
  cloud: DaemonCloudIdentity;
  slot: DaemonCaptureSlot;
  agentSessionSync: AgentSessionSyncService;
  agentComponentInvocationSync: AgentComponentInvocationSyncService;
  getTranscriptSync: () => TranscriptSyncService | null;
  observeSyncBatch: SyncLaneBatchEmit;
  appOtelRuntime: DesktopOtelRuntime;
  sessionMesh: DaemonSessionMesh;
}): AgentCaptureCoreOptions {
  const { session, cloud, slot } = input;
  const { manager } = session;
  return {
    ...buildAgentCaptureHostOptions({
      userDataPath: input.dataDir,
      settingsStore: input.settings,
      appOtelRuntime: input.appOtelRuntime,
      observeSyncBatch: input.observeSyncBatch,
      agentSessionSync: input.agentSessionSync,
      agentComponentInvocationSync: input.agentComponentInvocationSync,
      getTranscriptSync: input.getTranscriptSync,
      getApiKey: session.credentials.getApiKey,
      getAccessToken: session.credentials.getAccessToken,
      getApiOrigin: session.credentials.getApiOrigin,
      getAccountAdmission: () => manager.getAccountAdmission(),
      isDesktopSessionSignedOut: () => manager.isSignedOut(),
      getCloudReadComputeTargetId: () =>
        cloud.sessionSyncIdentity.onlineComputeTargetId(),
      getSyncComputeTargetId: () => cloud.sessionSyncIdentity.computeTargetId(),
      getUserIdentity: () => manager.getIdentity(),
      subscribeUserIdentityChanged: (listener) => {
        let last = manager.getIdentity();
        return manager.subscribe(() => {
          const next = manager.getIdentity();
          if (!sameUserIdentity(last, next)) {
            last = next;
            listener();
          }
        });
      },
      onTerminalFailure: (reason) => {
        gatewayLog.error("agent-monitor", reason);
        slot.state = DaemonCaptureState.Failed;
        slot.reason = reason;
      },
      setAgentMonitorRuntimeStatus: (status) => recordStatus(slot, status),
    }),
    getWindow: () => null,
    onSessionMeshHookEvent: (event) => input.sessionMesh.handle(event),
    onSessionMeshReady: () => input.sessionMesh.start(),
  };
}

export async function openDaemonCaptureCore(input: {
  options: Parameters<typeof buildCaptureOptions>[0];
  orgDirectoryCwd: string;
  isPackaged: boolean;
  isShuttingDown: () => boolean;
  shutdownSignal: AbortSignal;
  forkUtilityProcess: UtilityProcessForkFn;
}): Promise<void> {
  const { options, isShuttingDown } = input;
  const { slot, appOtelRuntime } = options;
  let lastError: unknown;
  for (const backoffMs of [...STORE_OPEN_RETRY_BACKOFF_MS, null]) {
    if (isShuttingDown()) {
      return;
    }
    try {
      await wireOrgDirectoryPersistence({ cwd: input.orgDirectoryCwd });
      const core = await createAgentCaptureCore(buildCaptureOptions(options), {
        userDataPath: options.dataDir,
        isPackaged: input.isPackaged,
        forkUtilityProcess: input.forkUtilityProcess,
      });
      if (isShuttingDown()) {
        core.beginClosing();
        await core.close();
        return;
      }
      slot.core = core;
      slot.state = DaemonCaptureState.Ready;
      return;
    } catch (error) {
      lastError = error;
      if (backoffMs === null || !isStoreOpenTimeoutError(error)) {
        break;
      }
      await sleepUnlessAborted(backoffMs, input.shutdownSignal);
    }
  }
  if (isShuttingDown()) {
    return;
  }
  const status = buildAgentMonitorFailureStatus(lastError);
  recordStatus(slot, status);
  gatewayLog.error(
    "agent-monitor",
    `failed to open the capture store: ${
      lastError instanceof Error ? lastError.message : String(lastError)
    }`
  );
  appOtelRuntime.emitAppExceptionEvent({
    error: buildMigrationFailureTelemetryError(lastError),
    origin: AppExceptionOrigin.Main,
    bootFailureKind: classifyBootFailureKind(lastError),
    bootFailureOutcome: AppBootFailureOutcome.Failed,
  });
}

function recordStatus(
  slot: DaemonCaptureSlot,
  status: AgentMonitorRuntimeStatus
): void {
  if (status.kind === "failed") {
    slot.state = DaemonCaptureState.Failed;
    slot.reason = status.reason ?? undefined;
  }
}

export function waitForCaptureOpen(
  captureSettled: Promise<void>,
  boundMs: number
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, boundMs);
  });
  return Promise.race([captureSettled.catch(() => undefined), bound]).finally(
    () => clearTimeout(timer)
  );
}

function sleepUnlessAborted(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export type DaemonSessionMesh = {
  handle: NonNullable<AgentCaptureCoreOptions["onSessionMeshHookEvent"]>;
  start: () => void;
};
