import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type CloudSyncBacklog,
  CloudSyncBacklogState,
} from "../../../shared/cloud-read-readiness-contract";
import { DESKTOP_STOPPED_LANE_READINESS_FEATURE_FLAG_KEY } from "../../../shared/stopped-lane-readiness-flag";
import {
  SyncLaneDeadLetteredBasis,
  SyncLaneDrainState,
} from "../../../shared/sync-burndown-contract";
import {
  type CloudSyncProgress,
  describeCloudSyncStatus,
  useCloudSyncBacklog,
} from "../use-cloud-sync-progress";
import { __resetRuntimeStatusPollForTests } from "../use-runtime-status-poll";

const enabledFlags = vi.hoisted(() => new Set<string>());
vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: (key: string) => enabledFlags.has(key),
  useFeatureFlagEnabledOptional: (key: string) => enabledFlags.has(key),
}));

const CURRENT_LANE_IDS = [
  "session_metadata",
  "invocation_parts",
  "transcript_archive",
  "component_inventory",
] as const;

const NEWER_LANE_ID = "future_lane";

const CAUGHT_UP: CloudSyncProgress = {
  identified: true,
  pendingBackfillSessions: 0,
  pendingIncrementalSessions: 0,
  backfilling: false,
  caughtUp: true,
  deadLetteredSessions: 0,
};

type WireLane = Record<string, unknown>;

function wireLane(lane: string, overrides: WireLane = {}): WireLane {
  return {
    lane,
    state: SyncLaneDrainState.Drained,
    resumeBlocked: false,
    itemsRemaining: 0,
    itemsRemainingIsLowerBound: false,
    deadLetteredCount: 0,
    deadLetteredBasis: SyncLaneDeadLetteredBasis.QueueStatusCount,
    unmeasuredRows: 0,
    notApplicableReason: null,
    parkedCount: 0,
    ...overrides,
  };
}

function currentLanes(
  overrides: Partial<Record<(typeof CURRENT_LANE_IDS)[number], WireLane>> = {}
): WireLane[] {
  return CURRENT_LANE_IDS.map((lane) => wireLane(lane, overrides[lane]));
}

function runtimeStatus(lanes: readonly WireLane[]): Record<string, unknown> {
  return {
    cloudSync: CAUGHT_UP,
    cloudReadReadiness: {
      sampledAtIso: "2026-09-16T12:00:00.000Z",
      importComplete: true,
      lanes,
    },
  };
}

async function readBacklog(status: unknown): Promise<CloudSyncBacklog> {
  __resetRuntimeStatusPollForTests();
  const getRuntimeStatus = vi.fn(() =>
    Promise.resolve(structuredClone(status))
  );
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: { getRuntimeStatus },
    writable: true,
  });
  const { result, unmount } = renderHook(() => useCloudSyncBacklog(true));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  const backlog = result.current;
  unmount();
  if (getRuntimeStatus.mock.calls.length !== 1) {
    throw new Error("the runtime-status payload was never served");
  }
  return backlog;
}

let desktopApiDescriptor: PropertyDescriptor | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  enabledFlags.clear();
  desktopApiDescriptor = Object.getOwnPropertyDescriptor(window, "desktopApi");
});

afterEach(() => {
  __resetRuntimeStatusPollForTests();
  if (desktopApiDescriptor) {
    Object.defineProperty(window, "desktopApi", desktopApiDescriptor);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a readiness payload from a newer main process (ISS-10375)", () => {
  it("still reads a current-shape payload as caught up", async () => {
    const backlog = await readBacklog(runtimeStatus(currentLanes()));

    expect(backlog.state).toBe(CloudSyncBacklogState.Drained);
    expect(describeCloudSyncStatus(CAUGHT_UP, backlog).label).toBe(
      "Up to date"
    );
  });

  it("admits a lane it does not know, and settles only on that lane's own drained state", async () => {
    const backlog = await readBacklog(
      runtimeStatus([...currentLanes(), wireLane(NEWER_LANE_ID)])
    );

    expect(backlog.state).toBe(CloudSyncBacklogState.Drained);
    expect(backlog.itemsRemaining).toBe(0);
    expect(describeCloudSyncStatus(CAUGHT_UP, backlog).label).toBe(
      "Up to date"
    );
  });

  it("counts the unknown lane's owed work instead of dropping it", async () => {
    const backlog = await readBacklog(
      runtimeStatus([
        ...currentLanes(),
        wireLane(NEWER_LANE_ID, {
          state: SyncLaneDrainState.Draining,
          itemsRemaining: 4,
        }),
      ])
    );

    expect(backlog.state).toBe(CloudSyncBacklogState.Outstanding);
    expect(backlog.itemsRemaining).toBe(4);
    expect(describeCloudSyncStatus(CAUGHT_UP, backlog)).toMatchObject({
      label: "Syncing (4 left)",
      tone: "pending",
    });
  });

  it("holds the verdict at Checking… while the unknown lane cannot size its remainder", async () => {
    const backlog = await readBacklog(
      runtimeStatus([
        ...currentLanes(),
        wireLane(NEWER_LANE_ID, {
          state: SyncLaneDrainState.RemainingUnknown,
          itemsRemaining: null,
        }),
      ])
    );

    expect(backlog.state).toBe(CloudSyncBacklogState.Unknown);
    expect(backlog.itemsRemaining).toBeNull();
    expect(describeCloudSyncStatus(CAUGHT_UP, backlog).label).toBe("Checking…");
  });

  it("reports what the unknown lane gave up on", async () => {
    const backlog = await readBacklog(
      runtimeStatus([
        ...currentLanes(),
        wireLane(NEWER_LANE_ID, {
          state: SyncLaneDrainState.DrainedWithDeadLetters,
          deadLetteredCount: 2,
        }),
      ])
    );

    expect(backlog.state).toBe(CloudSyncBacklogState.Abandoned);
    expect(backlog.deadLetteredCount).toBe(2);
    const cell = describeCloudSyncStatus(CAUGHT_UP, backlog);
    expect(cell.label).toBe("Synced with issues");
    expect(cell.detail).toContain("2 items could not be uploaded");
  });

  it("names the unknown lane's remainder in the generic unit, after the lanes it knows", async () => {
    enabledFlags.add(DESKTOP_STOPPED_LANE_READINESS_FEATURE_FLAG_KEY);
    const backlog = await readBacklog(
      runtimeStatus([
        wireLane(NEWER_LANE_ID, {
          state: SyncLaneDrainState.Draining,
          itemsRemaining: 4,
        }),
        ...currentLanes({
          component_inventory: {
            state: SyncLaneDrainState.Draining,
            itemsRemaining: 3,
          },
        }),
      ])
    );

    expect(backlog.laneRemainders).toEqual([
      {
        lane: "component_inventory",
        itemsRemaining: 3,
        itemsRemainingIsLowerBound: false,
      },
      {
        lane: NEWER_LANE_ID,
        itemsRemaining: 4,
        itemsRemainingIsLowerBound: false,
      },
    ]);
    expect(describeCloudSyncStatus(CAUGHT_UP, backlog)).toMatchObject({
      label: "Syncing (3 activity records and 4 items left)",
      detail:
        "3 activity records and 4 items still to upload to your workspace.",
    });
  });

  it("does not call the machine caught up while the unknown lane has never run", async () => {
    enabledFlags.add(DESKTOP_STOPPED_LANE_READINESS_FEATURE_FLAG_KEY);
    const backlog = await readBacklog(
      runtimeStatus([
        ...currentLanes(),
        wireLane(NEWER_LANE_ID, { state: SyncLaneDrainState.NeverStarted }),
      ])
    );

    expect(backlog.state).toBe(CloudSyncBacklogState.Unknown);
    expect(describeCloudSyncStatus(CAUGHT_UP, backlog).label).toBe("Checking…");
  });

  it("settles a never-started unknown lane exactly as a never-started known one, with the shipped flag off", async () => {
    const unknownLaneStopped = await readBacklog(
      runtimeStatus([
        ...currentLanes(),
        wireLane(NEWER_LANE_ID, { state: SyncLaneDrainState.NeverStarted }),
      ])
    );
    const knownLaneStopped = await readBacklog(
      runtimeStatus(
        currentLanes({
          component_inventory: { state: SyncLaneDrainState.NeverStarted },
        })
      )
    );

    expect(unknownLaneStopped.state).toBe(knownLaneStopped.state);
    expect(unknownLaneStopped.state).toBe(CloudSyncBacklogState.Drained);
  });
});

describe("what the renderer still rejects from a newer main process (ISS-10375)", () => {
  it("an unknown lane standing in for a missing known lane", async () => {
    const backlog = await readBacklog(
      runtimeStatus([
        ...currentLanes().filter((lane) => lane.lane !== "component_inventory"),
        wireLane(NEWER_LANE_ID),
      ])
    );

    expect(backlog.state).toBe(CloudSyncBacklogState.Unknown);
  });

  it("an unknown lane reported twice, rather than summing it twice", async () => {
    const owing = wireLane(NEWER_LANE_ID, {
      state: SyncLaneDrainState.Draining,
      itemsRemaining: 4,
    });
    const backlog = await readBacklog(
      runtimeStatus([...currentLanes(), owing, owing])
    );

    expect(backlog.state).toBe(CloudSyncBacklogState.Unknown);
    expect(backlog.itemsRemaining).toBeNull();
  });

  it("an unknown lane whose state its own counts cannot produce", async () => {
    const backlog = await readBacklog(
      runtimeStatus([
        ...currentLanes(),
        wireLane(NEWER_LANE_ID, {
          state: SyncLaneDrainState.Draining,
          itemsRemaining: 0,
        }),
      ])
    );

    expect(backlog.state).toBe(CloudSyncBacklogState.Unknown);
  });

  it("a drain state this build does not know", async () => {
    const backlog = await readBacklog(
      runtimeStatus([
        ...currentLanes(),
        wireLane(NEWER_LANE_ID, { state: "paused_by_newer_build" }),
      ])
    );

    expect(backlog.state).toBe(CloudSyncBacklogState.Unknown);
  });

  it("a known lane id carrying whitespace, in place of the lane it resembles", async () => {
    const backlog = await readBacklog(
      runtimeStatus([
        ...currentLanes().filter((lane) => lane.lane !== "session_metadata"),
        wireLane(" session_metadata "),
      ])
    );

    expect(backlog.state).toBe(CloudSyncBacklogState.Unknown);
  });

  it.each([
    ["an empty", ""],
    ["a whitespace-only", "  "],
  ])("%s lane id", async (_label, laneId) => {
    const backlog = await readBacklog(
      runtimeStatus([...currentLanes(), wireLane(laneId)])
    );

    expect(backlog.state).toBe(CloudSyncBacklogState.Unknown);
  });
});
