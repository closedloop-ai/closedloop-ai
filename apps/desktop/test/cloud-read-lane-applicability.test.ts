import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { cloudReadLaneNotApplicableReason } from "../src/shared/cloud-read-lane-applicability.js";
import {
  type CloudSyncBacklog,
  CloudSyncBacklogState,
  projectCloudReadReadiness,
  resolveCloudSyncBacklog,
} from "../src/shared/cloud-read-readiness-contract.js";
import {
  SYNC_LANE_IDS,
  SyncLaneDrainState,
  SyncLaneId,
} from "../src/shared/sync-burndown-contract.js";
import {
  burndownLane,
  burndownSnapshot,
} from "./helpers/sync-burndown-fixtures.js";

/**
 * ISS-6206 (davetho review on #5050): strict lane readiness may only settle
 * on a reason this app's CONFIGURATION carries. A lane that is merely stopped
 * — `idle_not_running` covers connectivity, credential, policy and
 * compute-target gates — gets no such licence, because its gate reopens on its
 * own and the burn-down that follows is what exposes the newly eligible work.
 *
 * Split out of `cloud-read-readiness-contract.test.ts` when that file reached
 * the 1,000-line ceiling; the burn-down fixtures both files build on live in
 * `helpers/sync-burndown-fixtures.ts`.
 */

const lane = burndownLane;
const snapshot = burndownSnapshot;

describe("laneReadinessUnattested — finality comes from config (ISS-6206 review)", () => {
  const STRICT_READINESS = { strictLaneReadiness: true };

  function stoppedTranscript(
    state: SyncLaneDrainState,
    transcriptSyncEnabled: boolean
  ): CloudSyncBacklog {
    return resolveCloudSyncBacklog(
      projectCloudReadReadiness({
        importComplete: true,
        snapshot: snapshot(
          SYNC_LANE_IDS.map((laneId) =>
            lane({
              lane: laneId,
              state:
                laneId === SyncLaneId.TranscriptArchive
                  ? state
                  : SyncLaneDrainState.Drained,
            })
          )
        ),
        notApplicableReason: (laneId) =>
          cloudReadLaneNotApplicableReason(laneId, { transcriptSyncEnabled }),
      }),
      STRICT_READINESS
    );
  }

  it("settles when the shortfall is a lane this config switched off", () => {
    const backlog = stoppedTranscript(SyncLaneDrainState.NeverStarted, false);

    assert.equal(backlog.state, CloudSyncBacklogState.Unknown);
    assert.equal(backlog.laneReadinessUnattested, true);
  });

  it("stays pending when the same lane is stopped with the switch ON", () => {
    const backlog = stoppedTranscript(SyncLaneDrainState.NeverStarted, true);

    assert.equal(backlog.state, CloudSyncBacklogState.Unknown);
    assert.equal(backlog.laneReadinessUnattested, false);
  });

  it("stays pending on idle_not_running, whose gates reopen on their own", () => {
    assert.equal(
      stoppedTranscript(SyncLaneDrainState.IdleNotRunning, true)
        .laneReadinessUnattested,
      false
    );
  });

  it("stays pending when a lane with no config answer is the one stopped", () => {
    const backlog = resolveCloudSyncBacklog(
      projectCloudReadReadiness({
        importComplete: true,
        snapshot: snapshot(
          SYNC_LANE_IDS.map((laneId) =>
            lane({
              lane: laneId,
              state:
                laneId === SyncLaneId.SessionMetadata
                  ? SyncLaneDrainState.IdleNotRunning
                  : SyncLaneDrainState.Drained,
            })
          )
        ),
        notApplicableReason: (laneId) =>
          cloudReadLaneNotApplicableReason(laneId, {
            transcriptSyncEnabled: false,
          }),
      }),
      STRICT_READINESS
    );

    assert.equal(backlog.laneReadinessUnattested, false);
  });

  it("does not dismiss across stopped → outstanding without an intervening settle", () => {
    const stopped = stoppedTranscript(SyncLaneDrainState.IdleNotRunning, true);
    assert.equal(stopped.laneReadinessUnattested, false);

    const running = resolveCloudSyncBacklog(
      projectCloudReadReadiness({
        importComplete: true,
        snapshot: snapshot(
          SYNC_LANE_IDS.map((laneId) =>
            lane({
              lane: laneId,
              state:
                laneId === SyncLaneId.TranscriptArchive
                  ? SyncLaneDrainState.Draining
                  : SyncLaneDrainState.Drained,
              itemsRemaining: laneId === SyncLaneId.TranscriptArchive ? 9 : 0,
            })
          )
        ),
        notApplicableReason: (laneId) =>
          cloudReadLaneNotApplicableReason(laneId, {
            transcriptSyncEnabled: true,
          }),
      }),
      STRICT_READINESS
    );

    assert.equal(running.state, CloudSyncBacklogState.Outstanding);
    assert.equal(running.laneReadinessUnattested, false);
  });
});
