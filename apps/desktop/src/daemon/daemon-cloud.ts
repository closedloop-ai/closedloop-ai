import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { createNegotiatedSessionSyncCapabilities } from "../main/agent-sync/agent-session-sync-capabilities.js";
import {
  type ComputeTargetLinkBlockWiring,
  createComputeTargetLinkBlockWiring,
} from "../main/agent-sync/compute-target-link-block-wiring.js";
import {
  createDesktopSyncLanes,
  type DesktopSyncLanes,
  refreshDesktopSyncWriteLanes,
  startDesktopSyncLanes,
  stopDesktopSyncLanes,
} from "../main/agent-sync/desktop-sync-lane-composition.js";
import {
  buildDesktopSyncLaneDeps,
  type DesktopSyncLaneDepsParams,
} from "../main/agent-sync/desktop-sync-lane-deps.js";
import { createTranscriptSyncLane } from "../main/agent-sync/desktop-sync-lane-factories.js";
import { identityBoundComputeTargetId } from "../main/agent-sync/identity-bound-compute-target.js";
import {
  createSessionSyncIdentityAdapter,
  type SessionSyncIdentityAdapter,
} from "../main/agent-sync/retained-compute-target-identity.js";
import {
  createSyncEgressGateAdapter,
  type SyncEgressGateAdapter,
} from "../main/agent-sync/sync-egress-gate-adapter.js";
import {
  CLOUD_DISABLED_BY_USER_STATUS,
  type CloudSocketStatus,
} from "../main/cloud/cloud-protocol.js";
import { ComputeTargetRegistrar } from "../main/cloud/compute-target-registrar.js";
import { registrationMachineIdentityDigest } from "../main/cloud/registration-machine-identity.js";
import type { AgentCaptureCore } from "../main/dashboard/agent-capture-core.js";
import { applySyncConsent } from "../main/ipc/sync-consent-apply.js";
import { afterSyncConsentWritten } from "../main/ipc/sync-consent-written.js";
import { gatewayLog } from "../main/logging/gateway-logger.js";
import { resolveDesktopMachineName } from "../main/machine-name.js";
import { applyDataSyncLevel } from "../main/settings/apply-data-sync-level.js";
import { setCloudConnectionEnabled } from "../main/settings/set-cloud-connection-enabled.js";
import type { SettingsStore } from "../main/settings/settings-store.js";
import type { DesktopOtelRuntime } from "../main/telemetry/app-otel-runtime.js";
import type { TranscriptSyncService } from "../main/transcript-sync/transcript-sync-service.js";
import { setMaterializedOpencodeRootForUserData } from "../main/transcript-sync/trusted-transcript-path.js";
import type { UtilityProcessForkFn } from "../main/utility-process/node-utility-process-fork.js";
import { BUILD_APP_VERSION } from "../shared/build-info.js";
import { CloudSocketState } from "../shared/cloud-socket-error.js";
import type { DaemonSessionRuntime } from "./daemon-session-runtime.js";

export type DaemonCloudIdentity = {
  registrar: ComputeTargetRegistrar;
  sessionSyncIdentity: SessionSyncIdentityAdapter;
  syncEgressGate: SyncEgressGateAdapter;
  linkBlock: ComputeTargetLinkBlockWiring;
  getServerCapabilities: ReturnType<
    typeof createNegotiatedSessionSyncCapabilities
  >["current"];
  bindLanes: (lanes: DesktopSyncLanes) => void;
};

export function createDaemonCloudIdentity(input: {
  session: DaemonSessionRuntime;
  settings: SettingsStore;
  getGatewayId: () => string;
  computeTargetRefreshMs?: number;
}): DaemonCloudIdentity {
  const { session, settings } = input;
  const { manager } = session;
  let lanes: DesktopSyncLanes | null = null;
  const refreshLanes = () => {
    if (lanes !== null) {
      refreshDesktopSyncWriteLanes(lanes);
    }
  };
  const sessionSyncIdentity: SessionSyncIdentityAdapter =
    createSessionSyncIdentityAdapter({
      getIdentity: () => manager.getIdentity(),
      getAuthStatus: () => manager.getState().status,
      getApiOrigin: () => settings.getApiOrigin(),
      getCloudStatus: () => registrar.getStatus(),
    });
  const capabilities =
    createNegotiatedSessionSyncCapabilities(sessionSyncIdentity);
  const onStatusChange = (status: CloudSocketStatus) => {
    if (status.state === CloudSocketState.Online) {
      sessionSyncIdentity.remember(status);
    }
    refreshLanes();
  };
  const registrar: ComputeTargetRegistrar = new ComputeTargetRegistrar({
    ...session.credentials,
    getAccountAdmission: () => manager.getAccountAdmission(),
    getMachineIdentityDigest: registrationMachineIdentityDigest,
    getRegistrationBody: () => ({
      machineName: resolveDesktopMachineName(),
      platform: process.platform,
      capabilities: { desktopClientVersion: BUILD_APP_VERSION },
      gatewayId: input.getGatewayId(),
    }),
    onRegistered: capabilities.recordRegistration,
    onStatusChange,
    logWarning: (message) => gatewayLog.warn("compute-target", message),
    refreshMs: input.computeTargetRefreshMs,
  });
  return {
    registrar,
    sessionSyncIdentity,
    syncEgressGate: createSyncEgressGateAdapter({
      getConsentRecord: () => settings.getSyncConsentRecord(),
      getSessionOrganizationId: () =>
        manager.getIdentity()?.organizationId ?? null,
    }),
    linkBlock: createComputeTargetLinkBlockWiring(() =>
      sessionSyncIdentity.onlineComputeTargetId()
    ),
    getServerCapabilities: capabilities.current,
    bindLanes: (composed) => {
      lanes = composed;
    },
  };
}

export type DaemonLanes = {
  lanes: DesktopSyncLanes;
  getTranscriptSync: () => TranscriptSyncService | null;
  start(): void;
  stop(): void;
  applyLevel(level: DataSyncLevel): void;
  applyConsent(level: DataSyncLevel): void;
  setCloudConnection(enabled: boolean): void;
};

export function composeDaemonLanes(input: {
  dataDir: string;
  session: DaemonSessionRuntime;
  settings: SettingsStore;
  cloud: DaemonCloudIdentity;
  appOtelRuntime: DesktopOtelRuntime;
  getCaptureCore: () => AgentCaptureCore | null;
  isShuttingDown: () => boolean;
  onLevelRecorded: () => void;
  forkWorker?: UtilityProcessForkFn;
  preparePayloads?: DesktopSyncLaneDepsParams["preparePayloads"];
  /** The ISS-9166 burn-down tee, forwarded verbatim; absent in the daemon. */
  onSyncBurndownSample?: DesktopSyncLaneDepsParams["onSyncBurndownSample"];
}): DaemonLanes {
  const { session, settings, cloud, getCaptureCore } = input;
  const { registrar, sessionSyncIdentity, syncEgressGate } = cloud;
  const { manager } = session;
  let transcriptSync: TranscriptSyncService | null = null;
  const getTranscriptSync = () => transcriptSync;
  const onlineTarget = () => sessionSyncIdentity.onlineComputeTargetId();
  const lanes = createDesktopSyncLanes(
    buildDesktopSyncLaneDeps({
      dataDir: input.dataDir,
      computeTargetLinkBlock: cloud.linkBlock.tracker,
      desktopSessionManager: manager,
      settings,
      sessionSyncIdentity,
      syncEgressGate,
      rendererGates: { waitForRendererBackgroundSlot: () => Promise.resolve() },
      appOtelRuntime: input.appOtelRuntime,
      getApiKey: session.credentials.getApiKey,
      getServerCapabilities: cloud.getServerCapabilities,
      getTranscriptComputeTargetId: onlineTarget,
      getDashboardRuntime: getCaptureCore,
      getTranscriptSync,
      preparePayloads: input.preparePayloads,
      onSyncBurndownSample: input.onSyncBurndownSample,
    })
  );
  cloud.bindLanes(lanes);
  const createTranscriptLane = () =>
    createTranscriptSyncLane({
      userDataPath: input.dataDir,
      forkWorker: input.forkWorker,
      desktopSessionManager: manager,
      settings,
      syncEgressGate,
      getAgentDashboardRuntime: getCaptureCore,
      getComputeTargetId: () =>
        identityBoundComputeTargetId(
          onlineTarget(),
          sessionSyncIdentity.computeTargetId()
        ),
    });
  setMaterializedOpencodeRootForUserData(input.dataDir);
  transcriptSync = settings.getTranscriptSyncEnabled()
    ? createTranscriptLane()
    : null;

  const { setCloudConnection, applyLevel } = createDaemonConnectivity({
    settings,
    registrar,
    sessionSyncIdentity,
    refreshLanes: () => refreshDesktopSyncWriteLanes(lanes),
    isShuttingDown: input.isShuttingDown,
    onLevelRecorded: input.onLevelRecorded,
    hasTranscriptSyncLane: () => transcriptSync !== null,
    startTranscriptSyncLane: () => {
      transcriptSync = createTranscriptLane();
      transcriptSync.start();
    },
  });

  return {
    lanes,
    getTranscriptSync,
    start: () => {
      startDesktopSyncLanes(lanes, {});
      transcriptSync?.start();
    },
    stop: () => {
      stopDesktopSyncLanes(lanes);
      transcriptSync?.stop();
    },
    applyLevel,
    applyConsent: (level) =>
      applySyncConsent(
        {
          getSyncObservabilityTier: () => settings.getSyncObservabilityTier(),
          getSyncConsentOrganizationId: () =>
            settings.getSyncConsentOrganizationId(),
          hasSyncConsentOrganizationBinding: () =>
            settings.hasSyncConsentOrganizationBinding(),
          clearSyncObservabilityTier: () =>
            settings.clearSyncObservabilityTier(),
          getSessionOrganizationId: () =>
            manager.getIdentity()?.organizationId ?? null,
          setSyncConsentOrganizationId: (organizationId) =>
            settings.setSyncConsentOrganizationId(organizationId),
          applyDataSyncLevel: applyLevel,
          onSyncObservabilityTierChanged: () =>
            afterSyncConsentWritten({
              transcriptSync,
              refreshSyncWriteLanes: () => refreshDesktopSyncWriteLanes(lanes),
            }),
        },
        { level }
      ),
    setCloudConnection,
  };
}

export function createDaemonConnectivity(input: {
  settings: SettingsStore;
  registrar: Pick<ComputeTargetRegistrar, "stop" | "restart">;
  sessionSyncIdentity: Pick<SessionSyncIdentityAdapter, "forget">;
  refreshLanes: () => void;
  isShuttingDown: () => boolean;
  onLevelRecorded: () => void;
  hasTranscriptSyncLane: () => boolean;
  startTranscriptSyncLane: () => void;
}): {
  setCloudConnection(enabled: boolean): void;
  applyLevel(level: DataSyncLevel): void;
} {
  const { settings, registrar } = input;
  let cloudConnectionEnabled = settings.getCloudConnectionEnabled();
  const setCloudConnection = (enabled: boolean) =>
    setCloudConnectionEnabled(enabled, {
      isGoldenMode: () => false,
      isEnabled: () => cloudConnectionEnabled,
      invalidateStartup: () => undefined,
      recordEnabled: (next) => {
        cloudConnectionEnabled = next;
        settings.setCloudConnectionEnabled(next);
      },
      stop: () => registrar.stop(),
      forgetIdentity: () => input.sessionSyncIdentity.forget(),
      applyDisabledState: () => registrar.stop(CLOUD_DISABLED_BY_USER_STATUS),
      applyIdleState: input.refreshLanes,
      restart: () => registrar.restart(),
    });
  const applyLevel = (level: DataSyncLevel) =>
    applyDataSyncLevel(level, {
      hasTranscriptSyncLane: input.hasTranscriptSyncLane,
      isGoldenMode: () => false,
      isShuttingDown: input.isShuttingDown,
      onLevelRecorded: input.onLevelRecorded,
      setCloudConnectionEnabled: setCloudConnection,
      setDataSyncLevel: (next) => settings.setDataSyncLevel(next),
      setPersistedCloudConnectionEnabled: (enabled) =>
        settings.setCloudConnectionEnabled(enabled),
      startTranscriptSyncLane: input.startTranscriptSyncLane,
    });
  return { setCloudConnection, applyLevel };
}
