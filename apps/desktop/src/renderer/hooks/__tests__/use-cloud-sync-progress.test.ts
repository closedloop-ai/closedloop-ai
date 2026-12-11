import { describe, expect, it } from "vitest";
import {
  type CloudReadReadinessSnapshot,
  type CloudSyncBacklog,
  CloudSyncBacklogState,
  resolveCloudSyncBacklog,
} from "../../../shared/cloud-read-readiness-contract";
import {
  SYNC_LANE_IDS,
  SyncLaneDeadLetteredBasis,
  SyncLaneDrainState,
  SyncLaneId,
} from "../../../shared/sync-burndown-contract";
import { describeUndeliverableItems } from "../../components/import-progress-display";
import {
  type CloudSyncProgress,
  describeCloudSyncStatus,
  parseCloudSync,
  parseCloudSyncBacklog,
  parseStrictCloudSyncBacklog,
} from "../use-cloud-sync-progress";

const CAUGHT_UP: CloudSyncProgress = {
  identified: true,
  pendingBackfillSessions: 0,
  pendingIncrementalSessions: 0,
  backfilling: false,
  caughtUp: true,
  deadLetteredSessions: 0,
};

function laneRow(
  overrides: Partial<CloudReadReadinessSnapshot["lanes"][number]>
): CloudReadReadinessSnapshot["lanes"][number] {
  return {
    lane: SyncLaneId.SessionMetadata,
    state: SyncLaneDrainState.Drained,
    resumeBlocked: false,
    itemsRemaining: 0,
    itemsRemainingIsLowerBound: false,
    deadLetteredCount: 0,
    deadLetteredBasis: SyncLaneDeadLetteredBasis.QueueStatusCount,
    unmeasuredRows: 0,
    ...overrides,
  };
}

function readiness(
  lanes: Partial<CloudReadReadinessSnapshot["lanes"][number]>[]
): CloudReadReadinessSnapshot {
  const named = lanes.map(laneRow);
  const namedIds = new Set(named.map((lane) => lane.lane));
  return {
    sampledAtIso: "2026-08-10T12:00:00.000Z",
    importComplete: true,
    lanes: [
      ...named,
      ...SYNC_LANE_IDS.filter((lane) => !namedIds.has(lane)).map((lane) =>
        laneRow({ lane })
      ),
    ],
  };
}

const DRAINED: CloudSyncBacklog = resolveCloudSyncBacklog(
  readiness([{ lane: SyncLaneId.SessionMetadata }])
);

const UNKNOWN: CloudSyncBacklog = resolveCloudSyncBacklog(null);

const MIKES_MACHINE: CloudReadReadinessSnapshot = readiness([
  { lane: SyncLaneId.SessionMetadata },
  {
    lane: SyncLaneId.InvocationParts,
    state: SyncLaneDrainState.DrainedWithDeadLetters,
    deadLetteredCount: 1,
    unmeasuredRows: 0,
  },
  { lane: SyncLaneId.TranscriptArchive },
  {
    lane: SyncLaneId.ComponentInventory,
    state: SyncLaneDrainState.Draining,
    itemsRemaining: 2985,
  },
]);

describe("parseCloudSync", () => {
  it("returns null when the payload is absent or has no cloudSync field", () => {
    expect(parseCloudSync(null)).toBeNull();
    expect(parseCloudSync("nope")).toBeNull();
    expect(parseCloudSync({})).toBeNull();
    expect(parseCloudSync({ cloudSync: null })).toBeNull();
  });

  it("returns the cloud-sync projection verbatim for a well-formed snapshot", () => {
    const cloudSync = {
      identified: true,
      pendingBackfillSessions: 12,
      pendingIncrementalSessions: 3,
      backfilling: true,
      caughtUp: false,
      deadLetteredSessions: 1,
    };
    expect(parseCloudSync({ cloudSync })).toEqual(cloudSync);
  });

  it("preserves deadLetteredComponents through the projection (ISS-4542 — not dropped between the runtime-status payload and the cell)", () => {
    const cloudSync = {
      identified: true,
      pendingBackfillSessions: 0,
      pendingIncrementalSessions: 0,
      backfilling: false,
      caughtUp: true,
      deadLetteredSessions: 0,
      deadLetteredComponents: 1,
    };
    const parsed = parseCloudSync({ cloudSync });
    expect(parsed?.deadLetteredComponents).toBe(1);
  });

  it("caught-up runtime-status payload with deadLetteredComponents drives the cell to 'Synced with issues' end-to-end (ISS-4542)", () => {
    const status = {
      cloudSync: {
        identified: true,
        pendingBackfillSessions: 0,
        pendingIncrementalSessions: 0,
        backfilling: false,
        caughtUp: true,
        deadLetteredSessions: 0,
        deadLetteredComponents: 1,
      },
      cloudReadReadiness: readiness([{ lane: SyncLaneId.SessionMetadata }]),
    };
    const cell = describeCloudSyncStatus(
      parseCloudSync(status),
      parseCloudSyncBacklog(status)
    );
    expect(cell.label).toBe("Synced with issues");
    expect(cell.tone).toBe("warning");
    expect(cell.detail).toContain("1 item");
  });
});

describe("the undeliverable-items sentence and the withheld acknowledgement", () => {
  function statusWithSessionDeadLetters(count: number) {
    return {
      cloudSync: { ...CAUGHT_UP, deadLetteredSessions: count },
      cloudReadReadiness: readiness([
        count > 0
          ? {
              lane: SyncLaneId.SessionMetadata,
              state: SyncLaneDrainState.DrainedWithDeadLetters,
              deadLetteredCount: count,
            }
          : { lane: SyncLaneId.SessionMetadata },
      ]),
    };
  }

  function cellFor(status: ReturnType<typeof statusWithSessionDeadLetters>) {
    return describeCloudSyncStatus(
      parseCloudSync(status),
      parseCloudSyncBacklog(status)
    );
  }

  it("says it while the session is held, and stops the moment the ack clears the row", () => {
    const held = cellFor(statusWithSessionDeadLetters(1));
    expect(held.detail).toBe(describeUndeliverableItems(1));
    expect(held.tone).toBe("warning");

    const acked = cellFor(statusWithSessionDeadLetters(0));
    expect(acked.detail).not.toContain(describeUndeliverableItems(1));
    expect(acked).toMatchObject({ label: "Up to date", tone: "success" });
  });
});

describe("parseCloudSyncBacklog", () => {
  it("resolves an absent cloudReadReadiness field to unknown, never drained", () => {
    for (const payload of [null, "nope", {}, { cloudReadReadiness: null }]) {
      expect(parseCloudSyncBacklog(payload).state).toBe(
        CloudSyncBacklogState.Unknown
      );
    }
  });

  it("resolves a sampled snapshot into the whole-app totals", () => {
    const backlog = parseCloudSyncBacklog({
      cloudReadReadiness: MIKES_MACHINE,
    });
    expect(backlog.state).toBe(CloudSyncBacklogState.Outstanding);
    expect(backlog.itemsRemaining).toBe(2985);
    expect(backlog.deadLetteredCount).toBe(1);
  });
});

describe("describeCloudSyncStatus", () => {
  it("is a muted dash when there is no snapshot or no cloud identity", () => {
    expect(describeCloudSyncStatus(null, DRAINED)).toMatchObject({
      label: "—",
      tone: "muted",
    });
    expect(
      describeCloudSyncStatus({ ...CAUGHT_UP, identified: false }, DRAINED)
    ).toMatchObject({ label: "—", tone: "muted" });
  });

  it("shows the whole-app remaining count while a walk drains", () => {
    const status = describeCloudSyncStatus(
      {
        ...CAUGHT_UP,
        caughtUp: false,
        backfilling: true,
        pendingBackfillSessions: 42,
      },
      resolveCloudSyncBacklog(
        readiness([
          {
            lane: SyncLaneId.SessionMetadata,
            state: SyncLaneDrainState.Draining,
            itemsRemaining: 42,
          },
        ])
      )
    );
    expect(status.tone).toBe("pending");
    expect(status.label).toBe("Syncing (42 left)");
    expect(status.detail).toContain(
      "42 items still to upload to your workspace"
    );
  });

  it("tints the in-progress label a warning when items are already dead-lettered", () => {
    const status = describeCloudSyncStatus(
      {
        ...CAUGHT_UP,
        caughtUp: false,
        backfilling: true,
        pendingBackfillSessions: 42,
        deadLetteredSessions: 3,
      },
      resolveCloudSyncBacklog(
        readiness([
          {
            lane: SyncLaneId.SessionMetadata,
            state: SyncLaneDrainState.Draining,
            itemsRemaining: 42,
            deadLetteredCount: 3,
            unmeasuredRows: 0,
          },
        ])
      )
    );
    expect(status.tone).toBe("warning");
    expect(status.label).toBe("Syncing (42 left)");
    expect(status.detail).toContain("3 items could not be uploaded");
  });

  it("settles to 'Up to date' only when every lane owes nothing", () => {
    expect(describeCloudSyncStatus(CAUGHT_UP, DRAINED)).toMatchObject({
      label: "Up to date",
      tone: "success",
    });
  });

  it("warns when nothing is left to attempt but a lane gave up", () => {
    const status = describeCloudSyncStatus(
      CAUGHT_UP,
      resolveCloudSyncBacklog(
        readiness([
          {
            lane: SyncLaneId.SessionMetadata,
            state: SyncLaneDrainState.DrainedWithDeadLetters,
            deadLetteredCount: 2,
            unmeasuredRows: 0,
          },
        ])
      )
    );
    expect(status.tone).toBe("warning");
    expect(status.label).toBe("Synced with issues");
    expect(status.detail).toContain("2 items could not be uploaded");
  });

  it("marks a lower-bound remainder as a floor rather than an exact count", () => {
    const status = describeCloudSyncStatus(
      { ...CAUGHT_UP, caughtUp: false },
      resolveCloudSyncBacklog(
        readiness([
          {
            lane: SyncLaneId.InvocationParts,
            state: SyncLaneDrainState.Draining,
            itemsRemaining: 1499,
            itemsRemainingIsLowerBound: true,
          },
        ])
      )
    );
    expect(status.label).toBe("Syncing (1,499+ left)");
    expect(status.detail).toContain("at least 1,499 items");
  });

  it("says 'Checking…' — never 'Up to date' — when nobody has measured yet", () => {
    expect(describeCloudSyncStatus(CAUGHT_UP, UNKNOWN)).toMatchObject({
      label: "Checking…",
      tone: "muted",
    });
  });

  it("still warns about a dead-letter it knows of even when the backlog is unmeasured", () => {
    const status = describeCloudSyncStatus(
      { ...CAUGHT_UP, deadLetteredSessions: 2 },
      UNKNOWN
    );
    expect(status.tone).toBe("warning");
    expect(status.detail).toContain("2 items could not be uploaded");
    expect(status.label).toBe("Sync issues");
    expect(status.detail).toContain("Still checking whether the rest");
  });
});

describe("ISS-5768: no indicator may claim complete while any lane owes work", () => {
  it("does not read 'Up to date' with the session lanes drained and the component inventory still owing", () => {
    const backlog = resolveCloudSyncBacklog(MIKES_MACHINE);
    const status = describeCloudSyncStatus(
      { ...CAUGHT_UP, caughtUp: true, deadLetteredComponents: 0 },
      backlog
    );
    expect(status.label).not.toBe("Up to date");
    expect(status.tone).not.toBe("success");
    expect(status.label).toBe("Syncing (2,985 left)");
  });

  it("quotes the same count the cutover badge quotes, so the two cannot disagree", () => {
    const backlog = resolveCloudSyncBacklog(MIKES_MACHINE);
    const status = describeCloudSyncStatus({ ...CAUGHT_UP }, backlog);
    expect(backlog.itemsRemaining).toBe(2985);
    expect(backlog.deadLetteredCount).toBe(1);
    expect(status.detail).toContain(
      "2,985 items still to upload to your workspace"
    );
    expect(status.detail).toContain("1 item could not be uploaded");
  });

  it("surfaces a dead-letter from a lane CloudSyncProgress has no field for", () => {
    for (const lane of [
      SyncLaneId.InvocationParts,
      SyncLaneId.TranscriptArchive,
    ]) {
      const status = describeCloudSyncStatus(
        CAUGHT_UP,
        resolveCloudSyncBacklog(
          readiness([
            { lane: SyncLaneId.SessionMetadata },
            {
              lane,
              state: SyncLaneDrainState.DrainedWithDeadLetters,
              deadLetteredCount: 1,
              unmeasuredRows: 0,
            },
          ])
        )
      );
      expect(status.label).toBe("Synced with issues");
      expect(status.tone).toBe("warning");
    }
  });

  it("counts a lane added later by default rather than silently excluding it", () => {
    const status = describeCloudSyncStatus(
      CAUGHT_UP,
      resolveCloudSyncBacklog(
        readiness([
          { lane: SyncLaneId.SessionMetadata },
          {
            lane: "a_lane_added_later" as SyncLaneId,
            state: "some_future_state" as SyncLaneDrainState,
            itemsRemaining: 9,
          },
        ])
      )
    );
    expect(status.label).toBe("Syncing (9 left)");
    expect(status.tone).toBe("pending");
  });
});

describe("describeCloudSyncStatus — stopped lanes and mixed units (ISS-6206)", () => {
  const STRICT = { strictLaneReadiness: true };

  it("stops saying 'Up to date' when a lane never started", () => {
    const backlog = resolveCloudSyncBacklog(
      readiness([
        { lane: SyncLaneId.SessionMetadata },
        {
          lane: SyncLaneId.TranscriptArchive,
          state: SyncLaneDrainState.NeverStarted,
        },
      ]),
      STRICT
    );

    expect(backlog.state).toBe(CloudSyncBacklogState.Unknown);
    expect(describeCloudSyncStatus(CAUGHT_UP, backlog)).toMatchObject({
      label: "Checking…",
    });
  });

  it("stops saying 'Up to date' when a lane's gate is shut", () => {
    const backlog = resolveCloudSyncBacklog(
      readiness([
        { lane: SyncLaneId.SessionMetadata },
        {
          lane: SyncLaneId.InvocationParts,
          state: SyncLaneDrainState.IdleNotRunning,
        },
      ]),
      STRICT
    );

    expect(describeCloudSyncStatus(CAUGHT_UP, backlog).label).not.toBe(
      "Up to date"
    );
  });

  it("still says 'Up to date' when every lane genuinely drained", () => {
    const backlog = resolveCloudSyncBacklog(
      readiness([
        { lane: SyncLaneId.SessionMetadata },
        { lane: SyncLaneId.TranscriptArchive },
      ]),
      STRICT
    );

    expect(describeCloudSyncStatus(CAUGHT_UP, backlog)).toMatchObject({
      label: "Up to date",
    });
  });

  it("reports a mixed-unit backlog per lane instead of one summed total", () => {
    const backlog = resolveCloudSyncBacklog(
      readiness([
        {
          lane: SyncLaneId.SessionMetadata,
          state: SyncLaneDrainState.Draining,
          itemsRemaining: 2900,
        },
        {
          lane: SyncLaneId.TranscriptArchive,
          state: SyncLaneDrainState.Draining,
          itemsRemaining: 12,
        },
      ]),
      STRICT
    );
    const status = describeCloudSyncStatus(CAUGHT_UP, backlog);

    expect(status.label).toBe(
      "Syncing (2,900 sessions and 12 transcripts left)"
    );
    expect(status.detail).toContain("2,900 sessions and 12 transcripts");
    expect(status.label).not.toContain("2,912");
    expect(status.detail).not.toContain("2,912");
  });

  it("hedges every lane's count while the import is still discovering history", () => {
    const backlog = resolveCloudSyncBacklog(
      {
        ...readiness([
          {
            lane: SyncLaneId.ComponentInventory,
            state: SyncLaneDrainState.Draining,
            itemsRemaining: 2985,
          },
        ]),
        importComplete: false,
      },
      STRICT
    );
    const status = describeCloudSyncStatus(CAUGHT_UP, backlog);

    expect(
      backlog.laneRemainders.every(
        (lane) => lane.itemsRemainingIsLowerBound === true
      )
    ).toBe(true);
    expect(status.label).toBe("Syncing (at least 2,985 activity records left)");
    expect(status.detail).toContain("at least 2,985 activity records");
  });

  it("drops the hedge once the import has finished discovering", () => {
    const backlog = resolveCloudSyncBacklog(
      readiness([
        {
          lane: SyncLaneId.ComponentInventory,
          state: SyncLaneDrainState.Draining,
          itemsRemaining: 2985,
        },
      ]),
      STRICT
    );

    expect(describeCloudSyncStatus(CAUGHT_UP, backlog).label).toBe(
      "Syncing (2,985 activity records left)"
    );
  });

  it("keeps the pre-ISS-6206 total when the Labs gate is closed", () => {
    const backlog = resolveCloudSyncBacklog(
      readiness([
        {
          lane: SyncLaneId.SessionMetadata,
          state: SyncLaneDrainState.Draining,
          itemsRemaining: 2900,
        },
        {
          lane: SyncLaneId.TranscriptArchive,
          state: SyncLaneDrainState.Draining,
          itemsRemaining: 12,
        },
      ])
    );

    expect(describeCloudSyncStatus(CAUGHT_UP, backlog).label).toBe(
      "Syncing (2,912 left)"
    );
  });
});

describe("describeCloudSyncStatus — no lane is unreachable under the cap (ISS-6206 review)", () => {
  const MIXED_UNIT_LANES = [
    {
      lane: SyncLaneId.SessionMetadata,
      state: SyncLaneDrainState.Draining,
      itemsRemaining: 3,
    },
    {
      lane: SyncLaneId.TranscriptArchive,
      state: SyncLaneDrainState.Draining,
      itemsRemaining: 7,
    },
    {
      lane: SyncLaneId.ComponentInventory,
      state: SyncLaneDrainState.Draining,
      itemsRemaining: 2985,
    },
  ];

  it("caps the label in canonical lane order", () => {
    const backlog = resolveCloudSyncBacklog(readiness(MIXED_UNIT_LANES), {
      strictLaneReadiness: true,
    });

    expect(describeCloudSyncStatus(CAUGHT_UP, backlog).label).toBe(
      "Syncing (3 sessions, 7 transcripts and 1 other kind left)"
    );
  });

  it("names the collapsed lane in full in the detail", () => {
    const backlog = resolveCloudSyncBacklog(readiness(MIXED_UNIT_LANES), {
      strictLaneReadiness: true,
    });

    expect(describeCloudSyncStatus(CAUGHT_UP, backlog).detail).toContain(
      "2,985 activity records"
    );
  });
});

describe("parseStrictCloudSyncBacklog — impossible lanes never settle", () => {
  it("rejects draining with nothing remaining", () => {
    const backlog = parseStrictCloudSyncBacklog({
      cloudReadReadiness: readiness([
        { state: SyncLaneDrainState.Draining, itemsRemaining: 0 },
      ]),
    });

    expect(backlog.state).toBe(CloudSyncBacklogState.Unknown);
    expect(backlog.laneReadinessUnattested).toBe(false);
    expect(backlog.itemsRemaining).toBeNull();
  });

  it("rejects remaining_unknown with a measured zero and no unmeasured rows", () => {
    const backlog = parseStrictCloudSyncBacklog({
      cloudReadReadiness: readiness([
        {
          itemsRemaining: 0,
          state: SyncLaneDrainState.RemainingUnknown,
          unmeasuredRows: 0,
        },
      ]),
    });

    expect(backlog.state).toBe(CloudSyncBacklogState.Unknown);
    expect(backlog.laneReadinessUnattested).toBe(false);
    expect(backlog.itemsRemaining).toBeNull();
  });

  it("accepts remaining_unknown once something is genuinely unmeasured", () => {
    const backlog = parseStrictCloudSyncBacklog({
      cloudReadReadiness: readiness([
        {
          itemsRemaining: 0,
          state: SyncLaneDrainState.RemainingUnknown,
          unmeasuredRows: 3,
        },
      ]),
    });

    expect(backlog.state).toBe(CloudSyncBacklogState.Unknown);
    expect(backlog.itemsRemaining).toBe(0);
  });

  it("accepts a blocked resume the renderer can re-derive", () => {
    const backlog = parseStrictCloudSyncBacklog({
      cloudReadReadiness: readiness([
        {
          itemsRemaining: 0,
          resumeBlocked: true,
          state: SyncLaneDrainState.RemainingUnknown,
          unmeasuredRows: 0,
        },
      ]),
    });

    expect(backlog.state).toBe(CloudSyncBacklogState.Unknown);
    expect(backlog.itemsRemaining).toBe(0);
  });

  it("still parses a payload from a main process that predates resumeBlocked", () => {
    const withField = readiness([{ lane: SyncLaneId.SessionMetadata }]);
    const older = JSON.parse(
      JSON.stringify(withField, (key, value) =>
        key === "resumeBlocked" ? undefined : value
      )
    ) as unknown;

    const backlog = parseStrictCloudSyncBacklog({ cloudReadReadiness: older });

    expect(backlog.state).toBe(CloudSyncBacklogState.Drained);
    expect(backlog.itemsRemaining).toBe(0);
  });

  it("degrades a new main's blocked resume to unknown, never to drained, on a renderer that predates the field", () => {
    const wedged = readiness([
      {
        itemsRemaining: 0,
        lane: SyncLaneId.SessionMetadata,
        resumeBlocked: true,
        state: SyncLaneDrainState.RemainingUnknown,
        unmeasuredRows: 0,
      },
    ]);
    const seenByOlderRenderer = JSON.parse(
      JSON.stringify(wedged, (key, value) =>
        key === "resumeBlocked" ? undefined : value
      )
    ) as unknown;

    const backlog = parseCloudSyncBacklog({
      cloudReadReadiness: seenByOlderRenderer,
    });

    expect(backlog.state).toBe(CloudSyncBacklogState.Unknown);
    expect(backlog.itemsRemaining).toBeNull();
    expect(
      parseStrictCloudSyncBacklog({
        cloudReadReadiness: seenByOlderRenderer,
      }).state
    ).toBe(CloudSyncBacklogState.Unknown);
    expect(describeCloudSyncStatus(CAUGHT_UP, backlog).label).toBe("Checking…");
  });

  it("still leaves a stopped lane free to carry any counts", () => {
    const backlog = parseStrictCloudSyncBacklog({
      cloudReadReadiness: readiness([
        {
          itemsRemaining: 41,
          state: SyncLaneDrainState.IdleNotRunning,
        },
      ]),
    });

    expect(backlog.state).toBe(CloudSyncBacklogState.Outstanding);
    expect(backlog.itemsRemaining).toBe(41);
  });
});
