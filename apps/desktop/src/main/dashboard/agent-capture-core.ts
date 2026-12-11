import type { TelemetryHarnessName } from "@closedloop-ai/telemetry-contract/resource";
import { dropOnDbHostLifecycleError } from "../../shared/db-host-fire-and-forget.js";
import { DesktopRendererEventChannel } from "../../shared/desktop-renderer-event-channel.js";
import type { DesktopIngestProgressReport } from "../../shared/ingest-quarantine-contract.js";
import { isAgentMonitorHooksEnabled } from "../agent-monitor/agent-monitor-hooks.js";
import type { SyncLaneBatchEmit } from "../agent-sync/sync-lane-cloud-health.js";
import {
  type CollectorEnabledState,
  getActiveCollectionMode,
  type HooksInstalledState,
} from "../collectors/engine/collection-mode.js";
import { CollectorManager } from "../collectors/engine/collector-manager.js";
import {
  createE2eBootImportAbandonFault,
  e2eBootImportAbandonPasses,
} from "../collectors/engine/e2e-boot-import-abandon-seam.js";
import {
  E2E_PARSE_QUARANTINE_CONFIG,
  isE2eParseQuarantineEnabled,
} from "../collectors/engine/e2e-parse-quarantine-seam.js";
import {
  type FileAccessBlock,
  probeFileAccessBlocks,
} from "../collectors/engine/file-access-probe.js";
import { harnessScanRoots } from "../collectors/engine/harness-scan-roots.js";
import { createMutualExclusivityMonitor } from "../collectors/engine/mutual-exclusivity-monitor.js";
import { createUtilityProcessHistoricalParseRunner } from "../collectors/engine/utility-process-historical-parse-runner.js";
import {
  createGoldenCollectors,
  stageGoldenCorpusInto,
} from "../collectors/golden/golden-collectors.js";
import type { MeteredUsageRow } from "../cost/reconciliation-worker.js";
import { createIngestBatchResumeCursorStore } from "../database/ingest-batch-resume-cursor-store.js";
import type { DbHostAgentDatabase } from "../database/sqlite.js";
import { createWiredStoreIntegrityProbe } from "../database/store-integrity-wiring.js";
import { sendToRendererWindow } from "../ipc/renderer-ipc.js";
import {
  attachPostBootMaintenanceSettle,
  createMaintenanceSettleNotifier,
} from "../lifecycle/post-boot-maintenance-settle.js";
import {
  type OnboardingParseProgressReading,
  readOnboardingParseProgress,
} from "../onboarding/onboarding-parse-progress.js";
import type { PackScanCoordinator } from "../packs/pack-scan-coordinator.js";
import { startAttributionEvidenceResendTrigger } from "../parse-policy/attribution-evidence-resend-trigger.js";
import { subscribeAttributionOwnersDerived } from "../parse-policy/attribution-owners-derived.js";
import { subscribeParsePolicyFlips } from "../parse-policy/parse-policy-resolver.js";
import {
  type AccountSourceHold,
  createAccountSourceHold,
} from "../session/account-source-hold.js";
import type { MaterializeImportHealthEvent } from "../telemetry/app-otel-runtime-import-health.js";
import { installImportHealthTracking } from "../telemetry/import-health-telemetry.js";
import { Observability } from "../telemetry/observability.js";
import type { UtilityProcessForkFn } from "../utility-process/node-utility-process-fork.js";
import { startAgentCaptureReceivers } from "./agent-capture-receiver-startup.js";
import { createAgentCaptureReceivers } from "./agent-capture-receivers.js";
import type { AgentDashboardDatabaseRuntime } from "./agent-dashboard-database-runtime.js";
import { createAgentDashboardDbHostLifecycle } from "./agent-dashboard-db-host-lifecycle.js";
import {
  desktopCatchupPollMs,
  desktopHistoricalImportDelayMs,
  desktopHistoricalImportStaggerMs,
} from "./agent-dashboard-runtime-import-schedule.js";
import { createAgentDashboardRuntimeLifecycle } from "./agent-dashboard-runtime-lifecycle.js";
import type {
  AgentCaptureCoreOptions,
  InvokeStoreOp,
} from "./agent-dashboard-runtime-options.js";
import { resolveIngestStateDir } from "./agent-dashboard-runtime-paths.js";
import {
  backfillClaudePlans,
  scanAgentDashboardPacks,
} from "./agent-dashboard-startup-maintenance.js";
import { createAgentDashboardStoreCoordinators } from "./agent-dashboard-store-coordinators.js";
import { resolveIngestStoreProvider } from "./ingest-store-provider.js";
import type { AgentDashboardMaintenanceProgress } from "./maintenance-progress-state.js";
import { createMaintenanceProgressState } from "./maintenance-progress-state.js";
import { resolveOpencodeWithheldReconciliation } from "./opencode-withheld-reconciliation.js";
import { createOwedLiveCaptureRecheck } from "./owed-live-capture-recheck.js";
import { createParsePolicyMaintenanceRerun } from "./parse-policy-maintenance-rerun.js";
import { createPostBootMaintenance } from "./post-boot-maintenance.js";
import { scheduleWhenRendererIdle } from "./post-boot-maintenance-idle-reschedule.js";
import { resolveRebuildSyncComputeTargetId } from "./rebuild-sync-compute-target.js";
import { createStartupBackgroundScheduler } from "./startup-background-scheduler.js";
import { createStartupHistoricalBackfillTask } from "./startup-historical-backfill.js";

export type AgentCaptureIpcContext = {
  getAgentDatabase: () => Promise<DbHostAgentDatabase>;
  invokeStoreOp: InvokeStoreOp;
  cancelRead: (token: string) => void;
};

export type AgentCaptureIpcRegistrar = {
  register: (context: AgentCaptureIpcContext) => void;
  unregister: () => void;
};

export type AgentCaptureCoreDeps = {
  userDataPath: string;
  isPackaged: boolean;
  forkUtilityProcess?: UtilityProcessForkFn;
  ipcRegistrar?: AgentCaptureIpcRegistrar;
  reconcileSessionMeshHooks?: () => void;
};

export type AgentCaptureCore = AgentDashboardDatabaseRuntime & {
  emitSyncBatch?: SyncLaneBatchEmit;
  noteMaterializeOutcome?: (
    harness: TelemetryHarnessName,
    kind: MaterializeImportHealthEvent
  ) => void;
  getUrl: () => string | null;
  isReady: () => boolean;
  startCollectors: () => void;
  getIngestProgress: () => DesktopIngestProgressReport;
  readParseProgress: (
    harnesses: readonly string[]
  ) => OnboardingParseProgressReading;
  getFileAccessBlocks: () => FileAccessBlock[];
  getMaintenanceProgress: () => AgentDashboardMaintenanceProgress;
  setImportPaused: (paused: boolean) => void;
  accountSourceHold: AccountSourceHold;
  stop: () => Promise<void>;
  close: () => Promise<void> | void;
  beginClosing: () => void;
  restartCollectors: () => Promise<void>;
  setCollectionHeld: (held: boolean) => Promise<void>;
  registerIpcHandlers: () => void;
  loadMeteredUsageRows: (
    cutoffIso: string
  ) => MeteredUsageRow[] | Promise<MeteredUsageRow[]>;
};

export async function createAgentCaptureCore(
  options: AgentCaptureCoreOptions,
  deps: AgentCaptureCoreDeps
): Promise<AgentCaptureCore> {
  const log = options.log ?? (() => {});
  const { userDataPath, forkUtilityProcess } = deps;
  let dbIpcRegistered = false;
  let collectorsStarted = false;
  let collectionHeld = false;
  let packScanCoordinator: PackScanCoordinator | null = null;
  const dbHostLifecycle = createAgentDashboardDbHostLifecycle({
    options: { ...options, userDataPath },
    log,
    getPackScanCoordinator: () => packScanCoordinator,
    ...(forkUtilityProcess ? { fork: forkUtilityProcess } : {}),
  });
  const agentDatabase = dbHostLifecycle.agentDatabase;
  const agentDatabasePromise = dbHostLifecycle.ready;
  const rawStoreOp = dbHostLifecycle.rawStoreOp;
  const invokeStoreOp = dbHostLifecycle.invokeStoreOp;

  const registerIpcHandlers = () => {
    if (dbIpcRegistered || !deps.ipcRegistrar) {
      return;
    }
    dbIpcRegistered = true;
    deps.ipcRegistrar.register({
      getAgentDatabase: () => agentDatabasePromise,
      invokeStoreOp,
      cancelRead: dbHostLifecycle.cancelRead,
    });
  };

  await agentDatabasePromise;
  registerIpcHandlers();
  log("agent-dashboard", "SQLite runtime active for Agent Dashboard database");
  sendToRendererWindow(
    options.getWindow(),
    DesktopRendererEventChannel.DbReady,
    {}
  );
  sendToRendererWindow(
    options.getWindow(),
    DesktopRendererEventChannel.DbChanged,
    {}
  );

  const lifecycle = createAgentDashboardRuntimeLifecycle(dbHostLifecycle);
  const isClosed = (): boolean => lifecycle.isClosed();
  const {
    notifyCollectorImportSettled,
    notifyCollectorImportTimedOut,
    notifyCollectorImportRetriesExhausted,
    notifySessionProjectionSettled,
    isSessionProjectionSettled,
    waitForBackgroundSlot,
    backgroundDelay,
    runAfterInitialBackgroundWorkAllowed,
  } = createStartupBackgroundScheduler({
    isClosed,
    log,
    waitForRendererBackgroundSlot: options.waitForRendererBackgroundSlot,
    whenInitialBackgroundWorkAllowed: options.whenInitialBackgroundWorkAllowed,
    whenInitialDashboardDataServed: options.whenInitialDashboardDataServed,
    onSessionProjectionReady: options.onInitialSessionProjectionReady,
  });
  const runStartupCatalogMaintenance = async (): Promise<void> => {
    if (isClosed()) {
      return;
    }
    await waitForBackgroundSlot();
    if (isClosed()) {
      return;
    }
    await scanAgentDashboardPacks(invokeStoreOp, log);
    await waitForBackgroundSlot();
    if (isClosed()) {
      return;
    }
    await backfillClaudePlans(invokeStoreOp, log);
    sendToRendererWindow(
      options.getWindow(),
      DesktopRendererEventChannel.DbChanged,
      {}
    );
  };
  runAfterInitialBackgroundWorkAllowed(
    "Startup catalog maintenance",
    runStartupCatalogMaintenance
  );

  runAfterInitialBackgroundWorkAllowed(
    "Startup historical backfill",
    createStartupHistoricalBackfillTask({ isClosed, agentDatabase, log })
  );

  const golden = options.golden ?? null;

  const storeCoordinators = createAgentDashboardStoreCoordinators({
    golden,
    rawStoreOp,
    log,
    ...(forkUtilityProcess ? { forkWorker: forkUtilityProcess } : {}),
  });
  packScanCoordinator = storeCoordinators.packScan;
  const collectorsLog = (message: string): void =>
    log("agent-collectors", message);
  const e2eParseQuarantineArmed = isE2eParseQuarantineEnabled(
    process.env,
    deps.isPackaged
  );
  const e2eBootImportAbandons = e2eBootImportAbandonPasses(
    process.env,
    deps.isPackaged
  );
  const historicalParseRunner = golden
    ? null
    : createUtilityProcessHistoricalParseRunner({
        log: collectorsLog,
        enablePoisonWorkerCapability: e2eParseQuarantineArmed,
        ...(forkUtilityProcess ? { forkWorker: forkUtilityProcess } : {}),
      });
  let maintenanceGeneration = 0;
  let maintenanceTask: Promise<void> | null = null;
  const maintenanceProgressState = createMaintenanceProgressState(
    (generation: number) => isMaintenanceActive(generation)
  );
  const { setPhase: setMaintenancePhase, setPhaseProgress } =
    maintenanceProgressState;
  const clearMaintenanceProgress = (): void => {
    maintenanceProgressState.clear();
  };

  const currentHooksState = (): HooksInstalledState => {
    return {
      claude: isAgentMonitorHooksEnabled(),
    };
  };

  const currentCollectorEnabledState = (): CollectorEnabledState =>
    options.getCollectorEnabledState?.() ?? {};

  const mutualExclusivityMonitor = createMutualExclusivityMonitor({
    onViolation: (harness, externalSessionId) => {
      dropOnDbHostLifecycleError(
        agentDatabase.recordCollectionModeViolation(harness, externalSessionId),
        { label: "collection-mode violation", log: collectorsLog }
      );
    },
    log: collectorsLog,
  });

  const { otlpReceiver, hookListener } = createAgentCaptureReceivers({
    options,
    agentDatabase,
    isPackaged: deps.isPackaged,
    currentHooksState,
    currentCollectorEnabledState,
    mutualExclusivityMonitor,
    log,
  });

  const isMaintenanceActive = (generation: number): boolean =>
    !isClosed() && maintenanceGeneration === generation;

  const schedulePostBootMaintenance = (claimImportComplete = true): void => {
    maintenanceScheduled = true;
    const generation = ++maintenanceGeneration;
    const task = attachPostBootMaintenanceSettle(
      runPostBootMaintenance(generation),
      generation,
      {
        isActive: isMaintenanceActive,
        onSettleActive: createMaintenanceSettleNotifier({
          claimImportComplete,
          onImportComplete: options.onInitialCollectorImportComplete,
          onSettled: notifySessionProjectionSettled,
        }),
        logError: (e: unknown) =>
          log(
            "post-boot-maintenance",
            `post-boot maintenance failed: ${e instanceof Error ? e.message : String(e)}`
          ),
        onFinally: () => {
          if (maintenanceGeneration === generation) {
            clearMaintenanceProgress();
          }
          if (maintenanceTask === task) {
            maintenanceTask = null;
          }
        },
      }
    );
    maintenanceTask = task;
  };

  let maintenanceScheduled = false;
  const rerunMaintenance = createParsePolicyMaintenanceRerun({
    isScheduled: () => maintenanceScheduled,
    currentPass: () => maintenanceTask,
    generation: () => maintenanceGeneration,
    isClosed,
    rerun: () => schedulePostBootMaintenance(false),
  });
  const unsubscribeParsePolicyFlips =
    subscribeParsePolicyFlips(rerunMaintenance);
  const owedLiveCaptureRecheck = createOwedLiveCaptureRecheck({
    db: agentDatabase,
    rerun: rerunMaintenance,
    isClosed,
    log: collectorsLog,
  });
  let failedRebuildReArm: { cancel: () => void } | null = null;
  const stopFailedRebuildReArmOnDerive = subscribeAttributionOwnersDerived(
    () => {
      failedRebuildReArm?.cancel();
      failedRebuildReArm = null;
    }
  );

  const stopAttributionEvidenceResend = startAttributionEvidenceResendTrigger({
    invokeStoreOp,
    state: options.attributionEvidenceResendState,
    isClosed,
    log: (message: string) => log("attribution-evidence-resend", message),
  });

  const { runPostBootMaintenance } = createPostBootMaintenance({
    onIngestFailure: (reason) => importHealth.noteIngestFailure(reason),
    isMaintenanceActive,
    setMaintenancePhase,
    setMaintenancePhaseProgress: setPhaseProgress,
    agentDatabase,
    getCollectors: () => collectorManager.getCollectors(),
    getHistoricalParseRunner: () => historicalParseRunner,
    invokeStoreOp,
    getWindow: options.getWindow,
    log: collectorsLog,
    cooperativeDelay: backgroundDelay,
    hasRecentRendererRead: options.hasRecentRendererRead,
    isDbHostUnderMemoryPressure: () => dbHostLifecycle.isUnderMemoryPressure(),
    injectSyncBackfillIds: options.injectSyncBackfillIds,
    resolveComputeTargetId: () => resolveRebuildSyncComputeTargetId(options),
    retryFailedRebuild: () => {
      failedRebuildReArm?.cancel();
      failedRebuildReArm = scheduleWhenRendererIdle({
        hasRecentRendererRead: options.hasRecentRendererRead,
        run: rerunMaintenance,
        log: collectorsLog,
        after: "a failed data-revision rebuild",
      });
    },
    owedLiveCaptureRecheck,
  });

  let timedOutMaintenanceReArm: { cancel: () => void } | null = null;

  const cancelCollectorMaintenance = async (): Promise<void> => {
    maintenanceGeneration++;
    timedOutMaintenanceReArm?.cancel();
    timedOutMaintenanceReArm = null;
    failedRebuildReArm?.cancel();
    failedRebuildReArm = null;
    owedLiveCaptureRecheck.cancel();
    clearMaintenanceProgress();
    await collectorManager.stop();
    historicalParseRunner?.stop();
    packScanCoordinator?.stop();
    const task = maintenanceTask;
    if (task) {
      await task.catch(() => {});
    }
  };

  const goldenStagingDir = stageGoldenCorpusInto(golden, userDataPath);

  let harnessProgressSource: CollectorManager | null = null;
  const importHealth = installImportHealthTracking({
    emitImportHealth: options.emitImportHealth,
    database: agentDatabase,
    reportHarnessProgress: () =>
      harnessProgressSource?.reportHarnessProgress() ?? [],
    readQuarantinedCounts: () =>
      collectorManager.getIngestProgress().quarantinedByStage,
    log: collectorsLog,
  });

  const opencodeWithheldReconciliation =
    await resolveOpencodeWithheldReconciliation({
      listRecordedScanPaths: () =>
        agentDatabase.diagnostics.listOpencodeWithheldScanPaths(),
      log: collectorsLog,
    });

  const ingestStores = await resolveIngestStoreProvider({
    database: agentDatabase,
    log: collectorsLog,
  });

  const accountSourceHold = createAccountSourceHold({
    cwd: userDataPath,
    getIdentity: () => options.getUserIdentity?.() ?? null,
    isSignedOut: () => options.isDesktopSessionSignedOut?.() ?? false,
    log: collectorsLog,
  });
  const collectorManager = new CollectorManager({
    importer: importHealth.importer,
    accountHold: accountSourceHold,
    onIngestFailure: importHealth.noteIngestFailure,
    onWatchLost: importHealth.noteWatchLost,
    stateDir: resolveIngestStateDir(userDataPath),
    ingestStores,
    batchResumeCursorStore: createIngestBatchResumeCursorStore({
      prisma: agentDatabase.prisma,
      invokeStoreOp,
    }),
    emit: (sessionId?: string) => {
      sendToRendererWindow(
        options.getWindow(),
        DesktopRendererEventChannel.DbChanged,
        {
          sessionId,
        }
      );
      options.onLocalSessionDataChanged?.();
    },
    onSessionSealed: options.onLocalSessionSealed,
    ...(goldenStagingDir
      ? { collectors: createGoldenCollectors(goldenStagingDir) }
      : {}),
    getCollectionMode: goldenStagingDir
      ? () => "disabled"
      : (harness) =>
          getActiveCollectionMode(
            harness,
            currentHooksState(),
            currentCollectorEnabledState()
          ),
    ...(goldenStagingDir
      ? {}
      : {
          isCollectorEnabled: (harness) =>
            currentCollectorEnabledState()[harness] !== false,
        }),
    onWatcherEmission: (harness, externalSessionId) => {
      mutualExclusivityMonitor.record(harness, externalSessionId, "watcher");
    },
    ...(options.onLiveTranscriptActivity
      ? { onLiveTranscriptActivity: options.onLiveTranscriptActivity }
      : {}),
    historicalImportDelayMs: desktopHistoricalImportDelayMs,
    historicalImportStaggerMs: desktopHistoricalImportStaggerMs,
    catchupPollMs: desktopCatchupPollMs,
    ...(e2eParseQuarantineArmed ? E2E_PARSE_QUARANTINE_CONFIG : {}),
    ...(e2eBootImportAbandons === null
      ? {}
      : {
          e2eAbandonHistoricalPass: createE2eBootImportAbandonFault(
            e2eBootImportAbandons
          ),
        }),
    ...(historicalParseRunner ? { historicalParseRunner } : {}),
    log: collectorsLog,
    cooperativeDelay: backgroundDelay,
    waitForRendererBackgroundSlot: waitForBackgroundSlot,
    onBootImportComplete: () => schedulePostBootMaintenance(),
    // them on the maintenance half: TIMEOUT re-arms the rebuild
    // (`claimImportComplete: false` keeps that a rebuild, not a readiness
    // claim); retriesExhausted opens projection only when no earlier timeout
    // already made that maintenance owed. ISS-14772: no renderer signal, so the
    // re-arm fires on its first main-process poll; the rebuild's own adaptive
    // pause still yields to the renderer.
    onBootImportTimeout: () => {
      notifyCollectorImportTimedOut();
      timedOutMaintenanceReArm = scheduleWhenRendererIdle({
        run: () => schedulePostBootMaintenance(false),
        log: collectorsLog,
      });
    },
    onBootImportRetriesExhausted: notifyCollectorImportRetriesExhausted,
    listExistingSessionIds: () => agentDatabase.listExistingSessionIds(),
    deleteSessionRow: (sessionId) => agentDatabase.deleteSessionRow(sessionId),
    onOpencodeSubagentsWithheld: (report) =>
      agentDatabase.diagnostics.recordOpencodeWithheld(
        report,
        new Date().toISOString()
      ),
    ...opencodeWithheldReconciliation,
  });
  harnessProgressSource = collectorManager;

  const storeIntegrityProbe = createWiredStoreIntegrityProbe({
    agentDatabase,
    emit: (diagnostics) => Observability.storeIntegrityResult(diagnostics),
    getIngestProgress: () => collectorManager.getIngestProgress(),
    log: (message: string) => collectorsLog(message),
  });

  const ensureOtlpReceiverStarted = (): Promise<void> =>
    startAgentCaptureReceivers({
      lifecycle,
      golden: Boolean(golden),
      hookListener,
      otlpReceiver,
      onSessionMeshReady: options.onSessionMeshReady,
      reconcileSessionMeshHooks: deps.reconcileSessionMeshHooks ?? noop,
      log: collectorsLog,
    });

  const runtime: AgentCaptureCore = {
    connection: agentDatabase.connection,
    syncSource: agentDatabase.syncSource,
    isInitialSessionProjectionReady: isSessionProjectionSettled,
    transcriptSync: agentDatabase.transcriptSync,
    invokeStoreOp,
    emitSyncBatch: options.emitSyncBatch,
    noteMaterializeOutcome: importHealth.noteMaterializeOutcome,
    getUrl: () => hookListener.getUrl(),
    isReady: () => hookListener.isReady(),
    getIngestProgress: () => collectorManager.getIngestProgress(),
    readParseProgress: (harnesses) =>
      readOnboardingParseProgress({
        remainingPendingBytes:
          collectorManager.remainingPendingBytes(harnesses),
        report: collectorManager.getIngestProgress(),
      }),
    getFileAccessBlocks: () =>
      probeFileAccessBlocks(
        harnessScanRoots(
          (harness) => currentCollectorEnabledState()[harness] !== false
        )
      ),
    getMaintenanceProgress: () => maintenanceProgressState.read(),
    accountSourceHold,
    setImportPaused: (paused: boolean) => {
      if (paused) {
        collectorManager.pauseImport();
      } else {
        collectorManager.resumeImport();
      }
    },
    startCollectors: () => {
      if (isClosed()) {
        return;
      }
      const pendingStartPromise = ensureOtlpReceiverStarted();
      void pendingStartPromise.then(() => {
        if (!lifecycle.isCurrentStart(pendingStartPromise)) {
          return;
        }
        collectorsStarted = true;
        if (!collectionHeld) {
          collectorManager.start();
        }
        storeIntegrityProbe.start();
      });
    },
    stop: async () => {
      if (!lifecycle.beginStop()) {
        return;
      }
      storeIntegrityProbe.stop();
      await cancelCollectorMaintenance();
      await importHealth.shutdown();
      await Promise.all([hookListener.stop(), otlpReceiver.stop()]);
    },
    beginClosing: lifecycle.beginClosing,
    close: () =>
      lifecycle.close(async () => {
        notifyCollectorImportSettled();
        unsubscribeParsePolicyFlips();
        stopFailedRebuildReArmOnDerive();
        stopAttributionEvidenceResend();
        unsubscribeAccountSourceHold?.();
        storeIntegrityProbe.stop();
        await cancelCollectorMaintenance();
        await importHealth.shutdown();
        if (dbIpcRegistered) {
          deps.ipcRegistrar?.unregister();
          dbIpcRegistered = false;
        }
        await Promise.all([hookListener.stop(), otlpReceiver.stop()]);
      }),
    restartCollectors: async () => {
      if (isClosed() || collectionHeld) {
        return;
      }
      await cancelCollectorMaintenance();
      if (isClosed() || collectionHeld) {
        return;
      }
      mutualExclusivityMonitor.reset();
      collectorManager.start();
    },
    setCollectionHeld: async (held: boolean) => {
      if (collectionHeld === held || isClosed()) {
        return;
      }
      collectionHeld = held;
      if (!collectorsStarted) {
        return;
      }
      if (held) {
        await cancelCollectorMaintenance();
      } else {
        await runtime.restartCollectors();
      }
    },
    registerIpcHandlers,
    loadMeteredUsageRows: (cutoffIso: string) =>
      agentDatabase.loadMeteredUsageRows(cutoffIso),
  };

  const unsubscribeAccountSourceHold = options.subscribeUserIdentityChanged?.(
    () => {
      if (accountSourceHold.sync() && collectorsStarted) {
        void runtime.restartCollectors();
      }
    }
  );
  accountSourceHold.sync();

  return runtime;
}

function noop(): void {}
