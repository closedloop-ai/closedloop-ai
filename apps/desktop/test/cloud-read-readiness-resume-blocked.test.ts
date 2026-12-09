import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  CloudSyncBacklogState,
  isCloudReadBacklogDrained,
  resolveCloudSyncBacklog,
} from "../src/shared/cloud-read-readiness-contract.js";
import {
  type SyncLaneBurndown,
  SyncLaneDrainState,
  SyncLaneId,
} from "../src/shared/sync-burndown-contract.js";
import {
  burndownLane as lane,
  projectConsentedReadiness as projectConsented,
  burndownSnapshot as snapshot,
} from "./helpers/sync-burndown-fixtures.js";

describe("projectCloudReadReadiness — the blocked resume (ISS-9823)", () => {
  it("carries resumeBlocked through, so the renderer can re-derive the state", () => {
    const projected = projectConsented({
      importComplete: true,
      snapshot: snapshot([
        lane({
          resumeBlocked: true,
          state: SyncLaneDrainState.RemainingUnknown,
          itemsRemaining: 0,
        }),
      ]),
    });

    assert.equal(projected.lanes[0]?.resumeBlocked, true);
    assert.equal(
      isCloudReadBacklogDrained(projected),
      false,
      "a lane whose resume is wedged has not established that it owes nothing"
    );
  });
});

describe("resolveCloudSyncBacklog — the blocked resume (ISS-9823)", () => {
  function wedgedSnapshot(sessionOverrides: Partial<SyncLaneBurndown> = {}) {
    return projectConsented({
      importComplete: true,
      snapshot: snapshot([
        lane({
          lane: SyncLaneId.SessionMetadata,
          resumeBlocked: true,
          state: SyncLaneDrainState.RemainingUnknown,
          ...sessionOverrides,
        }),
        lane({ lane: SyncLaneId.InvocationParts }),
        lane({ lane: SyncLaneId.TranscriptArchive }),
        lane({ lane: SyncLaneId.ComponentInventory }),
      ]),
    });
  }

  it("refuses to answer drained on the DEFAULT path, not just the strict one", () => {
    const backlog = resolveCloudSyncBacklog(wedgedSnapshot());

    assert.equal(backlog.state, CloudSyncBacklogState.Unknown);
    assert.equal(
      resolveCloudSyncBacklog(wedgedSnapshot(), { strictLaneReadiness: true })
        .state,
      CloudSyncBacklogState.Unknown,
      "and the two paths still agree about whether this snapshot has settled"
    );
  });

  it("refuses `abandoned` too, the other terminal claim at a zero total", () => {
    const backlog = resolveCloudSyncBacklog(
      wedgedSnapshot({ deadLetteredCount: 1 })
    );

    assert.equal(backlog.state, CloudSyncBacklogState.Unknown);
    assert.equal(
      backlog.deadLetteredCount,
      1,
      "and the dead letter is still reported — refusing the verdict is not dropping the count"
    );
  });

  it("still reports a measured backlog as outstanding, count intact", () => {
    const backlog = resolveCloudSyncBacklog(
      wedgedSnapshot({
        state: SyncLaneDrainState.Draining,
        itemsRemaining: 12,
      })
    );

    assert.equal(backlog.state, CloudSyncBacklogState.Outstanding);
    assert.equal(backlog.itemsRemaining, 12);
  });

  it("does not let a lane that STOPPED hold the aggregate at unknown", () => {
    for (const state of [
      SyncLaneDrainState.IdleNotRunning,
      SyncLaneDrainState.NeverStarted,
    ]) {
      assert.equal(
        resolveCloudSyncBacklog(wedgedSnapshot({ state })).state,
        CloudSyncBacklogState.Drained,
        `expected a ${state} lane's stale flag not to pin the aggregate`
      );
      assert.equal(
        resolveCloudSyncBacklog(wedgedSnapshot({ state }), {
          strictLaneReadiness: true,
        }).state,
        CloudSyncBacklogState.Unknown,
        `and strict lane readiness still refuses to settle on a ${state} lane`
      );
    }
  });

  it("leaves a healthy snapshot answering drained", () => {
    assert.equal(
      resolveCloudSyncBacklog(
        wedgedSnapshot({
          resumeBlocked: false,
          state: SyncLaneDrainState.Drained,
        })
      ).state,
      CloudSyncBacklogState.Drained
    );
  });
});
