import { describe, expect, it } from "vitest";
import {
  type CloudReadReadinessSnapshot,
  CloudSyncBacklogState,
} from "../../../shared/cloud-read-readiness-contract";
import {
  SYNC_LANE_IDS,
  SyncLaneDeadLetteredBasis,
  SyncLaneDrainState,
  SyncLaneId,
} from "../../../shared/sync-burndown-contract";
import { parseCloudSyncBacklog } from "../use-cloud-sync-progress";

type LaneRow = CloudReadReadinessSnapshot["lanes"][number];

function laneRow(overrides: Partial<LaneRow>): LaneRow {
  return {
    lane: SyncLaneId.SessionMetadata,
    state: SyncLaneDrainState.Drained,
    resumeBlocked: false,
    itemsRemaining: 0,
    itemsRemainingIsLowerBound: false,
    deadLetteredCount: 0,
    deadLetteredBasis: SyncLaneDeadLetteredBasis.QueueStatusCount,
    unmeasuredRows: 0,
    notApplicableReason: null,
    parkedCount: null,
    ...overrides,
  };
}

function readiness(session: Partial<LaneRow>): CloudReadReadinessSnapshot {
  return {
    sampledAtIso: "2026-08-10T12:00:00.000Z",
    importComplete: true,
    lanes: SYNC_LANE_IDS.map((lane) =>
      lane === SyncLaneId.SessionMetadata
        ? laneRow({ lane, ...session })
        : laneRow({ lane })
    ),
  };
}

function withoutBasis(snapshot: CloudReadReadinessSnapshot): unknown {
  return JSON.parse(
    JSON.stringify(snapshot, (key, value) =>
      key === "deadLetteredBasis" ? undefined : value
    )
  );
}

describe("parseCloudSyncBacklog — the dead-letter basis (ISS-9807)", () => {
  it("still settles a payload from a main process that predates the basis", () => {
    const backlog = parseCloudSyncBacklog({
      cloudReadReadiness: withoutBasis(readiness({})),
    });

    expect(backlog.state).toBe(CloudSyncBacklogState.Drained);
    expect(backlog.itemsRemaining).toBe(0);
  });

  it("accepts a never-read lane reported remaining_unknown, and answers unknown rather than drained", () => {
    const backlog = parseCloudSyncBacklog({
      cloudReadReadiness: readiness({
        state: SyncLaneDrainState.RemainingUnknown,
        deadLetteredBasis: SyncLaneDeadLetteredBasis.Unmeasured,
      }),
    });

    expect(backlog.state).toBe(CloudSyncBacklogState.Unknown);
    expect(backlog.itemsRemaining).toBe(0);
  });

  it("refuses a lane that claims drained on an unmeasured basis", () => {
    const backlog = parseCloudSyncBacklog({
      cloudReadReadiness: readiness({
        state: SyncLaneDrainState.Drained,
        deadLetteredBasis: SyncLaneDeadLetteredBasis.Unmeasured,
      }),
    });

    expect(backlog.state).toBe(CloudSyncBacklogState.Unknown);
    expect(backlog.itemsRemaining).toBeNull();
  });
});
