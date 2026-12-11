import type { DesktopSyncLaneDepsParams } from "../main/agent-sync/desktop-sync-lane-deps.js";
import { CLOUD_DISABLED_BY_USER_STATUS } from "../main/cloud/cloud-protocol.js";
import {
  acquireInstanceLock,
  type HeldInstanceLock,
  InstanceLockHolderKind,
  InstanceLockOutcome,
  type InstanceLockRecord,
} from "../main/lifecycle/cross-process-instance-lock.js";
import {
  drainPreInitLogToLocalTransport,
  installLocalDurableTransport,
} from "../main/logging/durable-log-sink.js";
import { gatewayLog } from "../main/logging/gateway-logger.js";
import { createSessionAnalysisConsentGate } from "../main/onboarding/session-analysis-consent-gate.js";
import { createAccountSessionMeshController } from "../main/session-mesh/session-mesh-composition.js";
import {
  reconcileSessionMeshHooksOnBoot,
  type SessionMeshHookReconcileInput,
} from "../main/session-mesh/session-mesh-hook-reconcile.js";
import {
  forkNodeUtilityProcess,
  type UtilityProcessForkFn,
} from "../main/utility-process/node-utility-process-fork.js";
import { followDaemonAccount } from "./daemon-account-follower.js";
import {
  type DaemonAuthContextOptions,
  openDaemonAuthContext,
} from "./daemon-auth-context.js";
import {
  createDaemonCaptureSlot,
  openDaemonCaptureCore,
  waitForCaptureOpen,
} from "./daemon-capture.js";
import {
  composeDaemonLanes,
  createDaemonCloudIdentity,
} from "./daemon-cloud.js";
import { createDaemonControlHandler } from "./daemon-control-handlers.js";
import type { DaemonStatus } from "./daemon-control-protocol.js";
import { startDaemonControlServer } from "./daemon-control-server.js";
import { startDaemonFeatureFlags } from "./daemon-feature-flags.js";
import { openDaemonLogFile } from "./daemon-log-file.js";
import { openDaemonPauseMarker } from "./daemon-pause-marker.js";
import { DaemonSessionRuntime } from "./daemon-session-runtime.js";
import {
  createDaemonLaneActivityLog,
  readDaemonStatus,
} from "./daemon-status.js";
import { startDaemonTelemetry } from "./daemon-telemetry.js";

export const DAEMON_SESSION_RESTORE_RETRY_MS = 60_000;

export const DAEMON_SHUTDOWN_CAPTURE_WAIT_MS = 5000;

export const DaemonStartOutcome = {
  Started: "started",
  Held: "held",
} as const;
export type DaemonStartOutcome =
  (typeof DaemonStartOutcome)[keyof typeof DaemonStartOutcome];

export type DaemonRootOptions = DaemonAuthContextOptions & {
  lockPath?: string;
  isPackaged?: boolean;
  forkUtilityProcess?: UtilityProcessForkFn;
  preparePayloads?: DesktopSyncLaneDepsParams["preparePayloads"];
  sessionRestoreRetryMs?: number;
  computeTargetRefreshMs?: number;
  shutdownCaptureWaitMs?: number;
  sessionMeshHooks?: DaemonSessionMeshHooks;
};

export type DaemonSessionMeshHooks = Pick<
  SessionMeshHookReconcileInput,
  "hooksDir" | "execPath" | "detectHarnessSupport"
>;

export type DaemonRoot = {
  dataDir: string;
  captureSettled: Promise<void>;
  stopped: Promise<void>;
  getStatus(): DaemonStatus;
  stop(): Promise<void>;
};

export type DaemonStartResult =
  | { outcome: typeof DaemonStartOutcome.Started; root: DaemonRoot }
  | { outcome: typeof DaemonStartOutcome.Held; holder: InstanceLockRecord };

export async function startDaemonRoot(
  options: DaemonRootOptions = {}
): Promise<DaemonStartResult> {
  const acquisition = acquireInstanceLock({
    kind: InstanceLockHolderKind.Daemon,
    lockPath: options.lockPath,
  });
  if (acquisition.outcome === InstanceLockOutcome.Held) {
    return { outcome: DaemonStartOutcome.Held, holder: acquisition.holder };
  }
  try {
    const root = await composeDaemonRoot(acquisition.lock, options);
    return { outcome: DaemonStartOutcome.Started, root };
  } catch (error) {
    acquisition.lock.release();
    throw error;
  }
}

async function composeDaemonRoot(
  lock: HeldInstanceLock,
  options: DaemonRootOptions
): Promise<DaemonRoot> {
  const startedAt = new Date().toISOString();
  const auth = openDaemonAuthContext(options);
  const { dataDir, stores, identity } = auth;
  const { settingsStore: settings, nodeUuidStore } = stores;
  const log = openDaemonLogFile(dataDir);
  installLocalDurableTransport(log.sink);
  drainPreInitLogToLocalTransport();

  const pauseMarker = openDaemonPauseMarker(dataDir);
  if (pauseMarker.take()) {
    settings.setCloudConnectionEnabled(true);
  }

  let shuttingDown = false;
  const isShuttingDown = () => shuttingDown;
  const shutdownAbort = new AbortController();
  const isPackaged = options.isPackaged ?? true;
  const forkUtilityProcess =
    options.forkUtilityProcess ?? forkNodeUtilityProcess;

  const session = new DaemonSessionRuntime({
    dataDir,
    sessionStore: auth.sessionStore,
    safeStorage: auth.safeStorage,
    popSigner: identity.popSigner,
    resolveGatewayId: () => identity.getGatewayId(),
    resolveApiOrigin: auth.resolveApiOrigin,
    logDiagnostic: (message) => gatewayLog.warn("session", message),
  });
  const followFeatureFlags = startDaemonFeatureFlags({ session, settings });
  const cloud = createDaemonCloudIdentity({
    session,
    settings,
    getGatewayId: () => identity.getGatewayId(),
    computeTargetRefreshMs: options.computeTargetRefreshMs,
  });
  const telemetry = startDaemonTelemetry({
    settings,
    session,
    sessionSyncIdentity: cloud.sessionSyncIdentity,
    getNodeUuid: () => nodeUuidStore.getOrCreateNodeUuid(),
    isPackaged,
  });
  const laneActivity = createDaemonLaneActivityLog();
  const appOtelRuntime = {
    ...telemetry.appOtelRuntime,
    emitSyncBatchEvent: (
      event: Parameters<typeof telemetry.appOtelRuntime.emitSyncBatchEvent>[0]
    ) => {
      laneActivity.record(event);
      telemetry.appOtelRuntime.emitSyncBatchEvent(event);
    },
  };

  const slot = createDaemonCaptureSlot();
  const reconcileMeshHooks = createDaemonMeshHookReconcile(
    dataDir,
    options.sessionMeshHooks
  );
  const sessionMesh = createAccountSessionMeshController({
    userDataPath: () => dataDir,
    isEnabled: () => !shuttingDown,
    sessionManager: () => session.manager,
    computeTargetId: () => cloud.sessionSyncIdentity.computeTargetId(),
    getApiOrigin: () => session.credentials.getApiOrigin(),
    log: (message) => gatewayLog.warn("session-mesh", message),
    installHooks: reconcileMeshHooks,
  });
  const consent = createSessionAnalysisConsentGate({
    isGoldenMode: () => false,
    isShuttingDown,
    logWarning: (message) => gatewayLog.warn("consent", message),
    settings: () => settings,
  });
  const daemonLanes = composeDaemonLanes({
    dataDir,
    session,
    settings,
    cloud,
    appOtelRuntime,
    getCaptureCore: () => slot.core,
    isShuttingDown,
    onLevelRecorded: () => consent.reconcile(),
    forkWorker: forkUtilityProcess,
    preparePayloads: options.preparePayloads,
  });
  const { lanes, getTranscriptSync } = daemonLanes;
  if (!settings.getCloudConnectionEnabled()) {
    cloud.registrar.stop(CLOUD_DISABLED_BY_USER_STATUS);
  }

  const stopFollowingAccount = followDaemonAccount({
    session,
    cloud,
    lanes,
    getTranscriptSync,
    followFeatureFlags,
    resetObservability: telemetry.resetForSession,
    isCloudEnabled: () => settings.getCloudConnectionEnabled(),
    isShuttingDown,
  });

  let restoreTail: Promise<void> = Promise.resolve();
  const restoreSession = () => {
    restoreTail = restoreTail.then(() => session.restore());
    return restoreTail;
  };
  const restoreRetry = setInterval(() => {
    if (
      session.manager.getIdentity() === null &&
      auth.sessionStore.hasSession()
    ) {
      restoreSession().catch(() => undefined);
    }
  }, options.sessionRestoreRetryMs ?? DAEMON_SESSION_RESTORE_RETRY_MS);
  restoreRetry.unref();

  const readStatus = () =>
    readDaemonStatus({
      dataDir,
      logPath: log.path,
      startedAt,
      session,
      settings,
      slot,
      cloud,
      lanes,
      getTranscriptSync,
      laneActivity,
    });

  let stopping: Promise<void> | null = null;
  let resolveStopped: () => void = () => undefined;
  const stopped = new Promise<void>((resolve) => {
    resolveStopped = resolve;
  });
  const stop = (): Promise<void> => {
    stopping ??= shutDown().finally(resolveStopped);
    return stopping;
  };

  const control = await startDaemonControlServer({
    dataDir,
    handle: createDaemonControlHandler({
      settings,
      slot,
      lanes: daemonLanes,
      pauseMarker,
      isSignedIn: () => session.manager.getIdentity() !== null,
      reconcileConsent: () => consent.reconcile(),
      reloadSession: () => {
        identity.reload();
        restoreTail = restoreTail.then(() => session.reload());
        return restoreTail;
      },
      requestShutdown: () => {
        setImmediate(() => {
          stop().catch(() => undefined);
        });
      },
      readStatus,
    }),
  });

  daemonLanes.start();
  restoreSession().catch(() => undefined);

  const captureSettled = openDaemonCaptureCore({
    options: {
      dataDir,
      session,
      settings,
      cloud,
      slot,
      agentSessionSync: lanes.agentSessionSync,
      agentComponentInvocationSync: lanes.agentComponentInvocationSync,
      getTranscriptSync,
      observeSyncBatch: (event) => cloud.linkBlock.observeSyncBatch(event),
      appOtelRuntime,
      sessionMesh,
    },
    orgDirectoryCwd: stores.orgDirectoryCwd,
    isPackaged,
    isShuttingDown,
    shutdownSignal: shutdownAbort.signal,
    forkUtilityProcess,
  }).then(() => {
    const { core } = slot;
    if (core === null) {
      return;
    }
    if (slot.importPaused) {
      core.setImportPaused(true);
      core.setCollectionHeld(true).catch(() => undefined);
    }
    consent.startCollectorsWhenAgreed({
      startCollectors: () => {
        slot.collecting = true;
        core.startCollectors();
      },
    });
  });

  async function shutDown(): Promise<void> {
    shuttingDown = true;
    shutdownAbort.abort();
    clearInterval(restoreRetry);
    stopFollowingAccount();
    cloud.registrar.stop();
    sessionMesh.stop();
    await waitForCaptureOpen(
      captureSettled,
      options.shutdownCaptureWaitMs ?? DAEMON_SHUTDOWN_CAPTURE_WAIT_MS
    );
    await slot.core?.stop();
    daemonLanes.stop();
    consent.dispose();
    slot.core?.beginClosing();
    await slot.core?.close();
    slot.core = null;
    await telemetry.stop();
    session.stop();
    await control.stop();
    log.close();
    lock.release();
  }

  return {
    dataDir,
    captureSettled,
    stopped,
    getStatus: readStatus,
    stop,
  };
}

function createDaemonMeshHookReconcile(
  dataDir: string,
  hooks: DaemonSessionMeshHooks | undefined
): (() => void) | undefined {
  if (hooks === undefined) {
    return undefined;
  }
  return () => {
    reconcileSessionMeshHooksOnBoot({
      ...hooks,
      userDataPath: dataDir,
      receiverState: null,
    }).catch(() => undefined);
  };
}
