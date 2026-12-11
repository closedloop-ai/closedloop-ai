import type { DesktopSyncLanes } from "../main/agent-sync/desktop-sync-lane-composition.js";
import { isGrokSessionCollectionEnabled } from "../main/settings/grok-collection-flag.js";
import type { SettingsStore } from "../main/settings/settings-store.js";
import type { DesktopSyncBatchEventInput } from "../main/telemetry/app-otel-runtime.js";
import type { TranscriptSyncService } from "../main/transcript-sync/transcript-sync-service.js";
import { BUILD_APP_VERSION } from "../shared/build-info.js";
import { CloudSocketState } from "../shared/cloud-socket-error.js";
import { hasRecordedSyncConsent } from "../shared/sync-consent.js";
import type { DaemonCaptureSlot } from "./daemon-capture.js";
import type { DaemonCloudIdentity } from "./daemon-cloud.js";
import type {
  DaemonLaneActivity,
  DaemonStatus,
} from "./daemon-control-protocol.js";
import type { DaemonSessionRuntime } from "./daemon-session-runtime.js";

export type DaemonLaneActivityLog = {
  record(event: DesktopSyncBatchEventInput): void;
  read(): DaemonLaneActivity[];
};

export function createDaemonLaneActivityLog(
  now: () => Date = () => new Date()
): DaemonLaneActivityLog {
  const latest = new Map<string, DaemonLaneActivity>();
  return {
    record: (event) => {
      if (event.lane === undefined) {
        return;
      }
      latest.set(event.lane, {
        lane: event.lane,
        outcome: event.outcome,
        ...(event.reason === undefined ? {} : { reason: event.reason }),
        at: now().toISOString(),
      });
    },
    read: () => [...latest.values()],
  };
}

export function readDaemonStatus(input: {
  dataDir: string;
  logPath: string;
  startedAt: string;
  session: DaemonSessionRuntime;
  settings: SettingsStore;
  slot: DaemonCaptureSlot;
  cloud: DaemonCloudIdentity;
  lanes: DesktopSyncLanes;
  getTranscriptSync: () => TranscriptSyncService | null;
  laneActivity: DaemonLaneActivityLog;
}): DaemonStatus {
  const { session, settings, slot, cloud, lanes } = input;
  const signIn = session.getStatus();
  const restoredIdentity = session.manager.getIdentity();
  const organizationId = restoredIdentity?.organizationId ?? null;
  const ingest = slot.core?.getIngestProgress();
  const syncProgress = lanes.agentSessionSync.getSyncProgress();
  const transcriptSync = input.getTranscriptSync();
  const cloudStatus = cloud.registrar.getStatus();
  return {
    pid: process.pid,
    version: BUILD_APP_VERSION,
    startedAt: input.startedAt,
    dataDir: input.dataDir,
    logPath: input.logPath,
    signIn: {
      state: signIn.state,
      account: signIn.account,
      restored: restoredIdentity !== null,
    },
    consent: {
      sessionAnalysisAgreed: settings.getSessionAnalysisAgreed(),
      syncConsentRecorded: hasRecordedSyncConsent(
        settings.getSyncConsentRecord(),
        organizationId
      ),
      dataSyncLevel: settings.getDataSyncLevel(),
      grokSessionCollection: isGrokSessionCollectionEnabled(),
    },
    capture: {
      state: slot.state,
      ...(slot.reason === undefined ? {} : { reason: slot.reason }),
      collecting: slot.collecting && !slot.importPaused,
      importPaused: slot.importPaused,
      sourcesTotal: ingest?.total ?? 0,
      sourcesProcessed: ingest?.processed ?? 0,
    },
    cloud: {
      enabled: settings.getCloudConnectionEnabled(),
      state: cloudStatus.state,
      computeTargetId: cloud.sessionSyncIdentity.computeTargetId(),
      ...(cloudStatus.state === CloudSocketState.Degraded
        ? { error: cloudStatus.error }
        : {}),
    },
    sessionSync: {
      pendingBackfillSessions: syncProgress.pendingBackfillSessions,
      pendingIncrementalSessions: syncProgress.pendingIncrementalSessions,
    },
    transcriptSync: {
      constructed: transcriptSync !== null,
      running: transcriptSync?.isRunning() ?? false,
    },
    lanes: input.laneActivity.read(),
  };
}
