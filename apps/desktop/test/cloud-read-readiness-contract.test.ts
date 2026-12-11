import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  CloudReadDeadLetteredBasis,
  type CloudReadLaneReadiness,
  CloudSyncBacklogState,
  cloudReadLaneOwesWork,
  hasCloudReadDeadLetters,
  isCloudReadBacklogDrained,
  resolveCloudSyncBacklog,
  totalCloudReadDeadLettered,
  totalCloudReadItemsRemaining,
  unknownCloudReadReadiness,
} from "../src/shared/cloud-read-readiness-contract.js";
import {
  SYNC_LANE_IDS,
  type SyncLaneBurndown,
  SyncLaneDeadLetteredBasis,
  SyncLaneDrainState,
  SyncLaneId,
} from "../src/shared/sync-burndown-contract.js";
import {
  burndownLane,
  burndownSnapshot,
  projectConsentedReadiness,
} from "./helpers/sync-burndown-fixtures.js";

const lane = burndownLane;
const snapshot = burndownSnapshot;

const projectConsented = projectConsentedReadiness;

describe("projectCloudReadReadiness", () => {
  it("projects a burn-down sample down to what a read-source decision needs", () => {
    const projected = projectConsented({
      importComplete: true,
      snapshot: snapshot([
        lane({
          state: SyncLaneDrainState.Draining,
          itemsRemaining: 200,
          itemsRemainingIsLowerBound: true,
        }),
        lane({ lane: SyncLaneId.TranscriptArchive, deadLetteredCount: 3 }),
      ]),
    });

    assert.equal(projected.sampledAtIso, "2026-08-07T12:00:00.000Z");
    assert.equal(projected.importComplete, true);
    assert.deepEqual(projected.lanes, [
      {
        lane: SyncLaneId.SessionMetadata,
        state: SyncLaneDrainState.Draining,
        itemsRemaining: 200,
        itemsRemainingIsLowerBound: true,
        deadLetteredCount: 0,
        deadLetteredBasis: SyncLaneDeadLetteredBasis.QueueStatusCount,
        resumeBlocked: false,
        unmeasuredRows: 0,
        notApplicableReason: null,
        parkedCount: null,
      },
      {
        lane: SyncLaneId.TranscriptArchive,
        state: SyncLaneDrainState.Drained,
        itemsRemaining: 0,
        itemsRemainingIsLowerBound: false,
        deadLetteredCount: 3,
        deadLetteredBasis: SyncLaneDeadLetteredBasis.QueueStatusCount,
        resumeBlocked: false,
        unmeasuredRows: 0,
        notApplicableReason: null,
        parkedCount: null,
      },
    ]);
  });

  it("projects an absent sample as UNKNOWN rather than as an empty, drained one", () => {
    const projected = projectConsented({
      importComplete: true,
      snapshot: null,
    });

    assert.equal(projected.sampledAtIso, null);
    assert.equal(projected.importComplete, false);
    assert.deepEqual(projected.lanes, []);
    assert.equal(isCloudReadBacklogDrained(projected), false);
  });
});

describe("isCloudReadBacklogDrained", () => {
  it("answers true only when every lane is `drained`", () => {
    const drained = projectConsented({
      importComplete: true,
      snapshot: snapshot([lane(), lane({ lane: SyncLaneId.InvocationParts })]),
    });
    assert.equal(isCloudReadBacklogDrained(drained), true);

    for (const state of [
      SyncLaneDrainState.NeverStarted,
      SyncLaneDrainState.IdleNotRunning,
      SyncLaneDrainState.Draining,
      SyncLaneDrainState.DrainedWithDeadLetters,
      SyncLaneDrainState.RemainingUnknown,
    ]) {
      const blocked = projectConsented({
        importComplete: true,
        snapshot: snapshot([lane(), lane({ state })]),
      });
      assert.equal(
        isCloudReadBacklogDrained(blocked),
        false,
        `${state} must not count as caught up`
      );
    }
  });

  it("answers false for a sample that measured no lanes", () => {
    assert.equal(
      isCloudReadBacklogDrained(
        projectConsented({
          importComplete: true,
          snapshot: snapshot([]),
        })
      ),
      false
    );
  });
});

describe("readiness totals", () => {
  it("sums what is owed, and reports UNKNOWN when a lane cannot measure its own", () => {
    const measured = projectConsented({
      importComplete: true,
      snapshot: snapshot([
        lane({ itemsRemaining: 12 }),
        lane({ lane: SyncLaneId.InvocationParts, itemsRemaining: 30 }),
      ]),
    });
    assert.equal(totalCloudReadItemsRemaining(measured), 42);

    const unmeasured = projectConsented({
      importComplete: true,
      snapshot: snapshot([
        lane({ itemsRemaining: 12 }),
        lane({
          lane: SyncLaneId.ComponentInventory,
          itemsRemaining: null,
        }),
      ]),
    });
    assert.equal(totalCloudReadItemsRemaining(unmeasured), null);
  });

  it("reports UNKNOWN for a snapshot that measured no lanes, not zero", () => {
    const notSampled = projectConsented({
      importComplete: true,
      snapshot: snapshot([]),
    });
    assert.equal(totalCloudReadItemsRemaining(notSampled), null);
    assert.equal(isCloudReadBacklogDrained(notSampled), false);
  });

  it("counts and detects abandoned work across lanes", () => {
    const projected = projectConsented({
      importComplete: true,
      snapshot: snapshot([
        lane({ deadLetteredCount: 2 }),
        lane({ lane: SyncLaneId.InvocationParts, deadLetteredCount: 5 }),
      ]),
    });

    assert.deepEqual(totalCloudReadDeadLettered(projected), {
      count: 7,
      basis: CloudReadDeadLetteredBasis.Measured,
    });
    assert.equal(hasCloudReadDeadLetters(projected), true);
    assert.equal(
      hasCloudReadDeadLetters(
        projectConsented({
          importComplete: true,
          snapshot: snapshot([lane()]),
        })
      ),
      false
    );
  });
});

describe("resolveCloudSyncBacklog", () => {
  it("reports the reported machine as outstanding, not drained (2,985 owed, 1 abandoned)", () => {
    const backlog = resolveCloudSyncBacklog(
      projectConsented({
        importComplete: true,
        snapshot: snapshot([
          lane({ lane: SyncLaneId.SessionMetadata }),
          lane({
            lane: SyncLaneId.InvocationParts,
            state: SyncLaneDrainState.DrainedWithDeadLetters,
            deadLetteredCount: 1,
          }),
          lane({ lane: SyncLaneId.TranscriptArchive }),
          lane({
            lane: SyncLaneId.ComponentInventory,
            state: SyncLaneDrainState.Draining,
            itemsRemaining: 2985,
          }),
        ]),
      })
    );
    assert.equal(backlog.state, CloudSyncBacklogState.Outstanding);
    assert.equal(backlog.itemsRemaining, 2985);
    assert.equal(backlog.deadLetteredCount, 1);
  });

  it("is drained only when every lane owes nothing", () => {
    const backlog = resolveCloudSyncBacklog(
      projectConsented({
        importComplete: true,
        snapshot: snapshot([
          lane({ lane: SyncLaneId.SessionMetadata }),
          lane({ lane: SyncLaneId.ComponentInventory }),
        ]),
      })
    );
    assert.equal(backlog.state, CloudSyncBacklogState.Drained);
    assert.equal(backlog.itemsRemaining, 0);
    assert.equal(backlog.deadLetteredCount, 0);
  });

  it("counts a lane this build has never heard of, by default, when it owes work", () => {
    const unknownLane = lane({
      lane: "a_lane_added_later" as SyncLaneId,
      state: "some_future_state" as SyncLaneDrainState,
      itemsRemaining: 7,
    });
    const backlog = resolveCloudSyncBacklog(
      projectConsented({
        importComplete: true,
        snapshot: snapshot([
          lane({ lane: SyncLaneId.SessionMetadata }),
          unknownLane,
        ]),
      })
    );
    assert.equal(backlog.state, CloudSyncBacklogState.Outstanding);
    assert.equal(backlog.itemsRemaining, 7);
  });

  it("treats an unmeasurable remainder as unknown, never as drained", () => {
    const backlog = resolveCloudSyncBacklog(
      projectConsented({
        importComplete: true,
        snapshot: snapshot([
          lane({ lane: SyncLaneId.SessionMetadata }),
          lane({
            lane: SyncLaneId.ComponentInventory,
            state: SyncLaneDrainState.RemainingUnknown,
            itemsRemaining: null,
          }),
        ]),
      })
    );
    assert.equal(backlog.state, CloudSyncBacklogState.Unknown);
    assert.equal(backlog.itemsRemaining, null);
  });

  it("reports abandoned when nothing is left to attempt but a lane gave up", () => {
    const backlog = resolveCloudSyncBacklog(
      projectConsented({
        importComplete: true,
        snapshot: snapshot([
          lane({
            lane: SyncLaneId.InvocationParts,
            state: SyncLaneDrainState.DrainedWithDeadLetters,
            deadLetteredCount: 3,
          }),
        ]),
      })
    );
    assert.equal(backlog.state, CloudSyncBacklogState.Abandoned);
    assert.equal(backlog.itemsRemaining, 0);
    assert.equal(backlog.deadLetteredCount, 3);
  });

  it("answers unknown — never drained — when nobody has looked", () => {
    for (const unmeasured of [
      null,
      unknownCloudReadReadiness(),
      projectConsented({ importComplete: true, snapshot: null }),
    ]) {
      const backlog = resolveCloudSyncBacklog(unmeasured);
      assert.equal(backlog.state, CloudSyncBacklogState.Unknown);
      assert.equal(backlog.itemsRemaining, null);
    }
  });

  it("does not hold a lane whose gate is shut with a measured empty queue against the app", () => {
    const backlog = resolveCloudSyncBacklog(
      projectConsented({
        importComplete: true,
        snapshot: snapshot([
          lane({ lane: SyncLaneId.SessionMetadata }),
          lane({
            lane: SyncLaneId.TranscriptArchive,
            state: SyncLaneDrainState.IdleNotRunning,
            itemsRemaining: 0,
          }),
        ]),
      })
    );
    assert.equal(backlog.state, CloudSyncBacklogState.Drained);
  });

  it("marks the total a lower bound when any lane's remainder is a floor", () => {
    const backlog = resolveCloudSyncBacklog(
      projectConsented({
        importComplete: true,
        snapshot: snapshot([
          lane({
            lane: SyncLaneId.InvocationParts,
            state: SyncLaneDrainState.Draining,
            itemsRemaining: 500,
            itemsRemainingIsLowerBound: true,
          }),
        ]),
      })
    );
    assert.equal(backlog.state, CloudSyncBacklogState.Outstanding);
    assert.equal(backlog.itemsRemainingIsLowerBound, true);
  });
});

describe("resolveCloudSyncBacklog — unclassifiable rows (ISS-5768)", () => {
  const UNCLASSIFIED_LANE = lane({
    lane: SyncLaneId.InvocationParts,
    state: SyncLaneDrainState.RemainingUnknown,
    itemsRemaining: 0,
    unmeasuredRows: 5,
    deadLetteredCount: 0,
  });

  it("is UNKNOWN, not drained, when a lane holds rows it could not classify", () => {
    const backlog = resolveCloudSyncBacklog(
      projectConsented({
        importComplete: true,
        snapshot: snapshot([
          lane({ lane: SyncLaneId.SessionMetadata }),
          UNCLASSIFIED_LANE,
        ]),
      })
    );
    assert.equal(backlog.state, CloudSyncBacklogState.Unknown);
  });

  it("counts that lane as owing work", () => {
    assert.equal(cloudReadLaneOwesWork(projectedLane(UNCLASSIFIED_LANE)), true);
  });

  it("still reports drained when the same lane classifies every row", () => {
    const backlog = resolveCloudSyncBacklog(
      projectConsented({
        importComplete: true,
        snapshot: snapshot([
          lane({ lane: SyncLaneId.SessionMetadata }),
          lane({
            lane: SyncLaneId.InvocationParts,
            state: SyncLaneDrainState.Drained,
            itemsRemaining: 0,
            unmeasuredRows: 0,
          }),
        ]),
      })
    );
    assert.equal(backlog.state, CloudSyncBacklogState.Drained);
  });
});

describe("resolveCloudSyncBacklog — import still discovering (ISS-5768)", () => {
  const CLEAN_LANES = [
    lane({ lane: SyncLaneId.SessionMetadata }),
    lane({ lane: SyncLaneId.ComponentInventory }),
  ];

  it("is UNKNOWN, not drained, while the import is still running", () => {
    const backlog = resolveCloudSyncBacklog(
      projectConsented({
        importComplete: false,
        snapshot: snapshot(CLEAN_LANES),
      })
    );
    assert.equal(backlog.state, CloudSyncBacklogState.Unknown);
  });

  it("is drained once the same lanes are joined by a finished import", () => {
    const backlog = resolveCloudSyncBacklog(
      projectConsented({
        importComplete: true,
        snapshot: snapshot(CLEAN_LANES),
      })
    );
    assert.equal(backlog.state, CloudSyncBacklogState.Drained);
  });

  it("refuses ABANDONED while the import runs — that claim says nothing is left to attempt", () => {
    const backlog = resolveCloudSyncBacklog(
      projectConsented({
        importComplete: false,
        snapshot: snapshot([
          lane({ lane: SyncLaneId.SessionMetadata }),
          lane({
            lane: SyncLaneId.InvocationParts,
            state: SyncLaneDrainState.DrainedWithDeadLetters,
            deadLetteredCount: 1,
          }),
        ]),
      })
    );
    assert.equal(backlog.state, CloudSyncBacklogState.Unknown);
    assert.equal(backlog.deadLetteredCount, 1);
  });

  it("reports a measured remainder as a FLOOR, since discovery can only add to it", () => {
    const backlog = resolveCloudSyncBacklog(
      projectConsented({
        importComplete: false,
        snapshot: snapshot([
          lane({
            lane: SyncLaneId.ComponentInventory,
            state: SyncLaneDrainState.Draining,
            itemsRemaining: 2985,
          }),
        ]),
      })
    );
    assert.equal(backlog.state, CloudSyncBacklogState.Outstanding);
    assert.equal(backlog.itemsRemaining, 2985);
    assert.equal(backlog.itemsRemainingIsLowerBound, true);
  });
});

function projectedLane(source: SyncLaneBurndown): CloudReadLaneReadiness {
  const projected = projectConsented({
    importComplete: true,
    snapshot: snapshot([source]),
  }).lanes[0];
  if (!projected) {
    throw new Error("projection must yield the lane");
  }
  return projected;
}

describe("resolveCloudSyncBacklog — stopped lanes (ISS-6206)", () => {
  const STRICT = { strictLaneReadiness: true };

  it("refuses to call a never_started lane drained on a measured zero", () => {
    const backlog = resolveCloudSyncBacklog(
      projectConsented({
        importComplete: true,
        snapshot: snapshot([
          lane(),
          lane({
            lane: SyncLaneId.TranscriptArchive,
            state: SyncLaneDrainState.NeverStarted,
          }),
        ]),
      }),
      STRICT
    );

    assert.equal(backlog.state, CloudSyncBacklogState.Unknown);
  });

  it("refuses to call an idle_not_running lane drained on a measured zero", () => {
    const backlog = resolveCloudSyncBacklog(
      projectConsented({
        importComplete: true,
        snapshot: snapshot([
          lane(),
          lane({
            lane: SyncLaneId.InvocationParts,
            state: SyncLaneDrainState.IdleNotRunning,
          }),
        ]),
      }),
      STRICT
    );

    assert.equal(backlog.state, CloudSyncBacklogState.Unknown);
    assert.equal(
      backlog.itemsRemaining,
      0,
      "the measured remainder is still reported — only the completeness claim is withheld"
    );
  });

  it("still reports drained when every lane is canonically drained", () => {
    const backlog = resolveCloudSyncBacklog(
      projectConsented({
        importComplete: true,
        snapshot: snapshot([
          lane(),
          lane({ lane: SyncLaneId.TranscriptArchive }),
        ]),
      }),
      STRICT
    );

    assert.equal(backlog.state, CloudSyncBacklogState.Drained);
  });

  it("does not let a dead letter carry a stopped lane into abandoned", () => {
    const backlog = resolveCloudSyncBacklog(
      projectConsented({
        importComplete: true,
        snapshot: snapshot([
          lane({
            state: SyncLaneDrainState.DrainedWithDeadLetters,
            deadLetteredCount: 1,
          }),
          lane({
            lane: SyncLaneId.TranscriptArchive,
            state: SyncLaneDrainState.NeverStarted,
          }),
        ]),
      }),
      STRICT
    );

    assert.equal(backlog.state, CloudSyncBacklogState.Unknown);
    assert.equal(
      backlog.deadLetteredCount,
      1,
      "the abandoned item is still reported — only the terminal claim is withheld"
    );
    assert.equal(backlog.laneReadinessUnattested, false);
  });

  it("calls a shortfall of only dead letters abandoned, not still-checking", () => {
    const deadLetteredOnly = projectConsented({
      importComplete: true,
      snapshot: snapshot([
        lane({
          state: SyncLaneDrainState.DrainedWithDeadLetters,
          deadLetteredCount: 1,
        }),
        ...SYNC_LANE_IDS.filter(
          (laneId) => laneId !== SyncLaneId.SessionMetadata
        ).map((laneId) => lane({ lane: laneId })),
      ]),
    });

    assert.equal(
      resolveCloudSyncBacklog(deadLetteredOnly, STRICT).state,
      CloudSyncBacklogState.Abandoned
    );
    assert.equal(
      resolveCloudSyncBacklog(deadLetteredOnly).state,
      CloudSyncBacklogState.Abandoned
    );
  });

  it("keeps a merely-stopped lane pending even beside a finished one", () => {
    const stoppedSibling = projectConsented({
      importComplete: true,
      snapshot: snapshot([
        lane({
          state: SyncLaneDrainState.DrainedWithDeadLetters,
          deadLetteredCount: 1,
        }),
        lane({
          lane: SyncLaneId.TranscriptArchive,
          state: SyncLaneDrainState.IdleNotRunning,
        }),
      ]),
    });

    assert.equal(
      resolveCloudSyncBacklog(stoppedSibling, STRICT).state,
      CloudSyncBacklogState.Unknown
    );
  });

  it("marks only the unattestable unknown, never a pending one", () => {
    assert.equal(
      resolveCloudSyncBacklog(null, STRICT).laneReadinessUnattested,
      false
    );
    assert.equal(
      resolveCloudSyncBacklog(
        projectConsented({
          importComplete: false,
          snapshot: snapshot([
            lane(),
            lane({ lane: SyncLaneId.InvocationParts }),
          ]),
        }),
        STRICT
      ).laneReadinessUnattested,
      false
    );
  });

  it("leaves the pre-ISS-6206 behavior in place when strict readiness is not requested", () => {
    const stopped = projectConsented({
      importComplete: true,
      snapshot: snapshot([
        lane(),
        lane({
          lane: SyncLaneId.TranscriptArchive,
          state: SyncLaneDrainState.NeverStarted,
        }),
      ]),
    });

    assert.equal(
      resolveCloudSyncBacklog(stopped).state,
      CloudSyncBacklogState.Drained
    );
    assert.deepEqual(resolveCloudSyncBacklog(stopped).laneRemainders, []);
  });

  it("reports a mixed-unit backlog as per-lane counts, never one summed total", () => {
    const backlog = resolveCloudSyncBacklog(
      projectConsented({
        importComplete: true,
        snapshot: snapshot([
          lane({ state: SyncLaneDrainState.Draining, itemsRemaining: 2900 }),
          lane({
            lane: SyncLaneId.TranscriptArchive,
            state: SyncLaneDrainState.Draining,
            itemsRemaining: 12,
            itemsRemainingIsLowerBound: true,
          }),
        ]),
      }),
      STRICT
    );

    assert.equal(backlog.state, CloudSyncBacklogState.Outstanding);
    assert.deepEqual(backlog.laneRemainders, [
      {
        lane: SyncLaneId.SessionMetadata,
        itemsRemaining: 2900,
        itemsRemainingIsLowerBound: false,
      },
      {
        lane: SyncLaneId.TranscriptArchive,
        itemsRemaining: 12,
        itemsRemainingIsLowerBound: true,
      },
    ]);
  });
});

describe("cloudSyncLaneRemainders — ordering (ISS-6206 review)", () => {
  function remaindersFor(
    lanes: readonly SyncLaneBurndown[]
  ): readonly string[] {
    return resolveCloudSyncBacklog(
      projectConsented({
        importComplete: true,
        snapshot: snapshot(lanes),
      }),
      { strictLaneReadiness: true }
    ).laneRemainders.map((remainder) => remainder.lane);
  }

  it("orders lanes canonically, not by a count whose units do not compare", () => {
    assert.deepEqual(
      remaindersFor([
        lane({ state: SyncLaneDrainState.Draining, itemsRemaining: 3 }),
        lane({
          lane: SyncLaneId.TranscriptArchive,
          state: SyncLaneDrainState.Draining,
          itemsRemaining: 7,
        }),
        lane({
          lane: SyncLaneId.ComponentInventory,
          state: SyncLaneDrainState.Draining,
          itemsRemaining: 2985,
        }),
      ]),
      [
        SyncLaneId.SessionMetadata,
        SyncLaneId.TranscriptArchive,
        SyncLaneId.ComponentInventory,
      ],
      "lanes must be listed in SYNC_LANE_IDS order, not remainder order"
    );
  });

  it("does not reshuffle when two unrelated lane counts cross", () => {
    const before = remaindersFor([
      lane({ state: SyncLaneDrainState.Draining, itemsRemaining: 101 }),
      lane({
        lane: SyncLaneId.TranscriptArchive,
        state: SyncLaneDrainState.Draining,
        itemsRemaining: 100,
      }),
    ]);
    const after = remaindersFor([
      lane({ state: SyncLaneDrainState.Draining, itemsRemaining: 99 }),
      lane({
        lane: SyncLaneId.TranscriptArchive,
        state: SyncLaneDrainState.Draining,
        itemsRemaining: 100,
      }),
    ]);

    assert.deepEqual(before, after);
    assert.deepEqual(before, [
      SyncLaneId.SessionMetadata,
      SyncLaneId.TranscriptArchive,
    ]);
  });

  it("orders canonically even when the payload arrives out of emission order", () => {
    assert.deepEqual(
      remaindersFor([
        lane({
          lane: SyncLaneId.ComponentInventory,
          state: SyncLaneDrainState.Draining,
          itemsRemaining: 3,
        }),
        lane({
          lane: SyncLaneId.TranscriptArchive,
          state: SyncLaneDrainState.Draining,
          itemsRemaining: 2,
        }),
        lane({ state: SyncLaneDrainState.Draining, itemsRemaining: 1 }),
      ]),
      [
        SyncLaneId.SessionMetadata,
        SyncLaneId.TranscriptArchive,
        SyncLaneId.ComponentInventory,
      ]
    );
  });
});
