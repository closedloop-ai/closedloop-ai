import type {
  CloudReadLaneReadiness,
  CloudSyncBacklog,
} from "../../../shared/cloud-read-readiness-contract";
import { resolveCloudSyncBacklog } from "../../../shared/cloud-read-readiness-contract";
import { ConnectionSecurityMode } from "../../../shared/connection-security";
import {
  SYNC_LANE_IDS,
  SyncLaneDeadLetteredBasis,
  SyncLaneDrainState,
  SyncLaneId,
} from "../../../shared/sync-burndown-contract";
import type { CloudStatus } from "../../hooks/use-cloud-status";
import { CloudStatusKind } from "../../hooks/use-cloud-status";
import type { CloudSyncProgress } from "../../hooks/use-cloud-sync-progress";
import { ConnectionStatusSection } from "./connection-status-section";

const meta = {
  title: "Composites v1.0/Desktop Shell/Connection Status Section",
  tags: ["deprecated"],
  component: ConnectionStatusSection,
  parameters: {
    layout: "padded",
  },
};

export default meta;

const STORY_GATEWAY_PORT = 41_234;

export const Connected = {
  render: () => (
    <ConnectionStatusSection
      cloudConnectionEnabled={true}
      cloudStatus={{ kind: CloudStatusKind.Online }}
      cloudSyncBacklog={DRAINED_BACKLOG}
      cloudSyncProgress={caughtUpSync()}
      gatewayHealthy={true}
      gatewayPort={STORY_GATEWAY_PORT}
      security={{
        detail: "Enhanced — requests are signed",
        mode: ConnectionSecurityMode.Enhanced,
      }}
      serverAlive={true}
    />
  ),
};

export const NeedsAttention = {
  render: () => (
    <ConnectionStatusSection
      cloudConnectionEnabled={true}
      cloudStatus={degradedCloudStatus()}
      cloudSyncBacklog={OUTSTANDING_BACKLOG}
      cloudSyncProgress={backfillingSync()}
      gatewayHealthy={false}
      gatewayPort={STORY_GATEWAY_PORT}
      security={{ mode: ConnectionSecurityMode.SigningUnavailable }}
      serverAlive={true}
    />
  ),
};

export const Offline = {
  render: () => (
    <ConnectionStatusSection
      cloudConnectionEnabled={false}
      cloudStatus={null}
      cloudSyncBacklog={DRAINED_BACKLOG}
      cloudSyncProgress={null}
      gatewayHealthy={false}
      gatewayPort={undefined}
      security={undefined}
      serverAlive={false}
    />
  ),
};

export const UnreportedPortAndSecurity = {
  render: () => (
    <ConnectionStatusSection
      cloudConnectionEnabled={true}
      cloudStatus={{ kind: CloudStatusKind.Unknown }}
      cloudSyncBacklog={DRAINED_BACKLOG}
      cloudSyncProgress={null}
      gatewayHealthy={true}
      gatewayPort={0}
      security="enhanced"
      serverAlive={true}
    />
  ),
};

export const HistorySyncStates = {
  tags: ["!manifest"],
  render: () => (
    <div className="flex flex-col gap-6">
      <ConnectionStatusSection
        cloudConnectionEnabled={true}
        cloudStatus={{ kind: CloudStatusKind.Online }}
        cloudSyncBacklog={OUTSTANDING_BACKLOG}
        cloudSyncProgress={backfillingSync()}
        gatewayHealthy={true}
        gatewayPort={STORY_GATEWAY_PORT}
        security={{ mode: ConnectionSecurityMode.Enhanced }}
        serverAlive={true}
      />
      <ConnectionStatusSection
        cloudConnectionEnabled={true}
        cloudStatus={{ kind: CloudStatusKind.Online }}
        cloudSyncBacklog={ABANDONED_BACKLOG}
        cloudSyncProgress={caughtUpSync()}
        gatewayHealthy={true}
        gatewayPort={STORY_GATEWAY_PORT}
        security={{ mode: ConnectionSecurityMode.Enhanced }}
        serverAlive={true}
      />
      <ConnectionStatusSection
        cloudConnectionEnabled={true}
        cloudStatus={{ kind: CloudStatusKind.Online }}
        cloudSyncBacklog={UNKNOWN_BACKLOG}
        cloudSyncProgress={caughtUpSync()}
        gatewayHealthy={true}
        gatewayPort={STORY_GATEWAY_PORT}
        security={{ mode: ConnectionSecurityMode.Enhanced }}
        serverAlive={true}
      />
    </div>
  ),
};

function backlogWith(
  overrides: Partial<CloudReadLaneReadiness>,
  importComplete = true
): CloudSyncBacklog {
  return resolveCloudSyncBacklog({
    sampledAtIso: "2026-08-10T12:00:00.000Z",
    importComplete,
    lanes: SYNC_LANE_IDS.map((lane) => ({
      lane,
      state: SyncLaneDrainState.Drained,
      resumeBlocked: false,
      itemsRemaining: 0,
      itemsRemainingIsLowerBound: false,
      deadLetteredCount: 0,
      deadLetteredBasis: SyncLaneDeadLetteredBasis.QueueStatusCount,
      unmeasuredRows: 0,
      ...(lane === overrides.lane ? overrides : {}),
    })),
  });
}

const DRAINED_BACKLOG: CloudSyncBacklog = backlogWith({});

const OUTSTANDING_BACKLOG: CloudSyncBacklog = backlogWith({
  lane: SyncLaneId.ComponentInventory,
  state: SyncLaneDrainState.Draining,
  itemsRemaining: 2985,
});

const ABANDONED_BACKLOG: CloudSyncBacklog = backlogWith({
  lane: SyncLaneId.InvocationParts,
  state: SyncLaneDrainState.DrainedWithDeadLetters,
  deadLetteredCount: 1,
});

const UNKNOWN_BACKLOG: CloudSyncBacklog = resolveCloudSyncBacklog(null);

function caughtUpSync(): CloudSyncProgress {
  return {
    backfilling: false,
    caughtUp: true,
    deadLetteredComponents: 0,
    deadLetteredSessions: 0,
    identified: true,
    pendingBackfillSessions: 0,
    pendingIncrementalSessions: 0,
  };
}

function backfillingSync(): CloudSyncProgress {
  return {
    backfilling: true,
    caughtUp: false,
    deadLetteredComponents: 0,
    deadLetteredSessions: 0,
    identified: true,
    pendingBackfillSessions: 128,
    pendingIncrementalSessions: 0,
  };
}

function degradedCloudStatus(): CloudStatus {
  return {
    error: "Cloud relay handshake failed",
    kind: CloudStatusKind.Degraded,
  };
}
