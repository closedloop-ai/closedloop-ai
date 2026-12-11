import assert from "node:assert/strict";
import {
  LaneGiveUpSource,
  SyncReason,
} from "@closedloop-ai/telemetry-contract/sync";
import { test } from "vitest";
import { SESSION_LANE_STALL_CEILING_MS } from "../src/main/agent-sync/agent-session-sync-backoff-policy.js";
import { createSessionFoldRunners } from "../src/main/agent-sync/agent-session-sync-fold-runners.js";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import { DesktopAgentSessionsAckReason } from "../src/main/cloud/cloud-protocol.js";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import { LANE_STALL_RETRY_FLOOR_MS } from "../src/shared/lane-stall-clock.js";
import { foldRunnerViewStub } from "./agent-session-sync-lane-stall-fixtures.js";
import {
  flushAgentSessionSync,
  makeServiceWithIdentity,
  runWithMockedNow,
} from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const NOW_MS = Date.parse("2026-08-03T12:00:00.000Z");
const UPDATED_AT = "2026-06-08T12:00:00.000Z";
const RETIRED_FLAT_WINDOW_MS = 30_000;

function unauthenticatedLane(target: string): {
  service: ReturnType<typeof makeServiceWithIdentity>;
  attempts: () => number;
  source: FakeSyncSource;
} {
  const source = new FakeSyncSource([makeSyncedSession("unauth", UPDATED_AT)]);
  let attempts = 0;
  const service = makeServiceWithIdentity(
    source,
    () => {
      attempts += 1;
      return Promise.resolve({
        accepted: false as const,
        reason: DesktopAgentSessionsAckReason.Unauthenticated,
      });
    },
    target
  );
  return { service, attempts: () => attempts, source };
}

test("ISS-8610: a sustained 401 stages off its run instead of polling flat", async () => {
  const lane = unauthenticatedLane("target-401-stages");

  try {
    await runWithMockedNow(async ({ advance }) => {
      lane.service.start();
      await flushAgentSessionSync();
      assert.equal(lane.attempts(), 1, "the first 401 opens the run");

      advance(RETIRED_FLAT_WINDOW_MS + 1);
      lane.service.refresh();
      await flushAgentSessionSync();
      assert.equal(
        lane.attempts(),
        1,
        "the retired flat 30s window buys nothing: the run opens on the gate's floor"
      );

      advance(LANE_STALL_RETRY_FLOOR_MS);
      lane.service.refresh();
      await flushAgentSessionSync();
      assert.equal(
        lane.attempts(),
        2,
        "and one elapsed floor buys exactly one more attempt"
      );

      advance(LANE_STALL_RETRY_FLOOR_MS + 1);
      lane.service.refresh();
      await flushAgentSessionSync();
      assert.equal(
        lane.attempts(),
        2,
        "the ladder STAGED: a second floor no longer clears the second rung"
      );

      advance(LANE_STALL_RETRY_FLOOR_MS);
      lane.service.refresh();
      await flushAgentSessionSync();
      assert.equal(
        lane.attempts(),
        3,
        "which is twice the floor, and it buys the next attempt"
      );
    }, NOW_MS);
  } finally {
    lane.service.stop();
  }
});

test("ISS-8610: a recovery signal buys ONE immediate attempt inside the 401 backoff", async () => {
  const lane = unauthenticatedLane("target-401-rearm");

  try {
    await runWithMockedNow(async () => {
      lane.service.start();
      await flushAgentSessionSync();
      assert.equal(lane.attempts(), 1);

      lane.service.refresh();
      await flushAgentSessionSync();
      assert.equal(
        lane.attempts(),
        1,
        "an ordinary tick inside the backoff window attempts nothing"
      );

      lane.service.noteLaneRecoverySignal();
      lane.service.refresh();
      await flushAgentSessionSync();
      assert.equal(
        lane.attempts(),
        2,
        "a genuine sign-in or org-policy transition buys the attempt immediately"
      );
    }, NOW_MS);
  } finally {
    lane.service.stop();
  }
});

test("ISS-8610: a 401 run that outlives the ceiling stamps a durable give-up and stops attempting", async () => {
  const TARGET = "target-401-gives-up";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const lane = unauthenticatedLane(TARGET);

  try {
    await runWithMockedNow(async ({ advance }) => {
      lane.service.start();
      await flushAgentSessionSync();
      assert.deepEqual(
        lane.source.laneRunWrites,
        [
          {
            sourceKey: key,
            run: {
              laneStalledSince: new Date(NOW_MS).toISOString(),
              laneGaveUpAt: null,
              laneGaveUpReason: null,
              laneGaveUpSource: null,
            },
          },
        ],
        "a run that has just opened records its origin and has given up on nothing"
      );

      advance(SESSION_LANE_STALL_CEILING_MS + 1);
      lane.service.refresh();
      await flushAgentSessionSync();
      const gaveUpAt = new Date(
        NOW_MS + SESSION_LANE_STALL_CEILING_MS + 1
      ).toISOString();
      assert.equal(
        lane.attempts(),
        2,
        "the attempt that crossed the ceiling still happened"
      );
      assert.deepEqual(
        lane.source.laneRunWrites.at(-1),
        {
          sourceKey: key,
          run: {
            laneStalledSince: new Date(NOW_MS).toISOString(),
            laneGaveUpAt: gaveUpAt,
            laneGaveUpReason: SyncReason.Unauthenticated,
            laneGaveUpSource: LaneGiveUpSource.EnvironmentalGate,
          },
        },
        "and it stamped the lane-level give-up with its cause and its producer"
      );
      assert.equal(
        lane.source.persistedSyncState(key)?.laneGaveUpAt,
        gaveUpAt,
        "which is what an operator reads, and what a relaunch resumes"
      );

      advance(RETIRED_FLAT_WINDOW_MS + 1);
      lane.service.refresh();
      await flushAgentSessionSync();
      assert.equal(
        lane.attempts(),
        2,
        "a given-up lane holds: before this ticket it re-attempted every 30s forever"
      );
    }, NOW_MS);
  } finally {
    lane.service.stop();
  }
});

test("ISS-8610: an accepted batch ends the environmental RUN, so the next outage opens at the floor", async () => {
  const TARGET = "target-401-answered";
  const source = new FakeSyncSource([makeSyncedSession("first", UPDATED_AT)]);
  let attempts = 0;
  let rejecting = true;
  const service = makeServiceWithIdentity(
    source,
    () => {
      attempts += 1;
      if (rejecting) {
        return Promise.resolve({
          accepted: false as const,
          reason: DesktopAgentSessionsAckReason.Unauthenticated,
        });
      }
      return Promise.resolve({ accepted: true as const });
    },
    TARGET
  );

  try {
    await runWithMockedNow(async ({ advance }) => {
      service.start();
      await flushAgentSessionSync();
      assert.equal(attempts, 1, "the outage opens");

      advance(LANE_STALL_RETRY_FLOOR_MS);
      rejecting = false;
      service.refresh();
      await flushAgentSessionSync();
      assert.equal(
        attempts,
        2,
        "and the elapsed floor buys the attempt that is accepted"
      );

      rejecting = true;
      source.upsert(makeSyncedSession("second", "2026-06-08T13:00:00.000Z"));
      service.refresh();
      await flushAgentSessionSync();
      assert.equal(
        attempts,
        3,
        "an answered lane is not held, so the new work is attempted"
      );

      advance(LANE_STALL_RETRY_FLOOR_MS + 1);
      service.refresh();
      await flushAgentSessionSync();
      assert.equal(
        attempts,
        4,
        "one floor clears it: the accepted batch ended the run, so this outage opened on rung one rather than inheriting the previous one's age"
      );
    }, NOW_MS);
  } finally {
    service.stop();
  }
});

test("ISS-8610: a held lane does not attempt NEW work either — the gate is the lane's, not one batch's", async () => {
  const TARGET = "target-401-holds-new-work";
  const lane = unauthenticatedLane(TARGET);

  try {
    await runWithMockedNow(async ({ advance }) => {
      lane.service.start();
      await flushAgentSessionSync();
      assert.equal(lane.attempts(), 1, "the outage opens");

      lane.source.upsert(
        makeSyncedSession("arrived-mid-outage", "2026-06-08T13:00:00.000Z")
      );
      lane.service.refresh();
      await flushAgentSessionSync();
      assert.equal(
        lane.attempts(),
        1,
        "a session collected inside the backoff window is held with the rest of the lane"
      );

      advance(LANE_STALL_RETRY_FLOOR_MS);
      lane.service.refresh();
      await flushAgentSessionSync();
      assert.equal(
        lane.attempts(),
        2,
        "and rides out on the same elapsed rung, rather than on no clock at all"
      );
    }, NOW_MS);
  } finally {
    lane.service.stop();
  }
});

test("ISS-8610: the progress surface reports a lane-deferred row as NOT ready to send", async () => {
  const lane = unauthenticatedLane("target-401-progress");

  try {
    await runWithMockedNow(async ({ advance }) => {
      lane.service.start();
      await flushAgentSessionSync();

      advance(RETIRED_FLAT_WINDOW_MS + 1);
      const progress = lane.service.getSyncProgress();
      assert.equal(
        (progress.readyBackfillSessions ?? 0) +
          (progress.readyIncrementalSessions ?? 0),
        0,
        "a row parked by the lane gate reads as deferred, not as ready-to-send"
      );
      assert.equal(
        progress.caughtUp,
        false,
        "and it is still owed — deferred is not delivered"
      );
    }, NOW_MS);
  } finally {
    lane.service.stop();
  }
});

test("ISS-8610: a give-up stamp read back on launch is RESUMED by the gate, not just left on the column", async () => {
  const seededTargets = [
    {
      target: "target-401-resumed",
      laneGaveUpAt: new Date(NOW_MS - 10 * 60_000).toISOString(),
    },
    { target: "target-401-not-resumed", laneGaveUpAt: undefined },
  ] as const;
  const saidGivenUpByTarget = new Map<string, boolean>();

  for (const seeded of seededTargets) {
    const lane = unauthenticatedLane(seeded.target);
    lane.source.seedSyncState(buildAgentSessionSyncSourceKey(seeded.target), {
      observedTopUpdatedAt: null,
      observedIdsAtTopUpdatedAt: [],
      ...(seeded.laneGaveUpAt
        ? {
            laneGaveUpAt: seeded.laneGaveUpAt,
            laneGaveUpSource: LaneGiveUpSource.EnvironmentalGate,
          }
        : {}),
    });
    gatewayLog.clear();
    try {
      await runWithMockedNow(async () => {
        lane.service.start();
        await flushAgentSessionSync();
      }, NOW_MS);
    } finally {
      lane.service.stop();
    }
    saidGivenUpByTarget.set(
      seeded.target,
      gatewayLog
        .getEntries()
        .some((entry) => entry.message.includes("the lane has GIVEN UP"))
    );
    gatewayLog.clear();
  }

  assert.equal(
    saidGivenUpByTarget.get("target-401-not-resumed"),
    false,
    "the control: a lane with nothing on record is five minutes into a fresh run and says so"
  );
  assert.equal(
    saidGivenUpByTarget.get("target-401-resumed"),
    true,
    "and a lane handed a stamp on launch reports itself terminal on its very next failure — it resumed the give-up rather than starting a new day"
  );
});

test("ISS-8610: a restart INSIDE the re-arm window sends nothing, so restarts cannot spend a batch each", async () => {
  const TARGET = "target-401-restart-inside-window";
  const lane = unauthenticatedLane(TARGET);
  lane.source.seedSyncState(buildAgentSessionSyncSourceKey(TARGET), {
    observedTopUpdatedAt: null,
    observedIdsAtTopUpdatedAt: [],
    laneGaveUpAt: new Date(NOW_MS - 60_000).toISOString(),
    laneGaveUpSource: LaneGiveUpSource.EnvironmentalGate,
  });
  try {
    await runWithMockedNow(async () => {
      lane.service.start();
      await flushAgentSessionSync();
    }, NOW_MS);
  } finally {
    lane.service.stop();
  }
  assert.equal(
    lane.attempts(),
    0,
    "a lane still inside its give-up's re-arm window sends nothing on launch"
  );
});

test("ISS-8610: a same-account token renewal ends the 401 pacing window", async () => {
  const lane = unauthenticatedLane("target-401-renewal");

  try {
    await runWithMockedNow(async () => {
      lane.service.start();
      await flushAgentSessionSync();
      assert.equal(lane.attempts(), 1, "the 401 opens the run");

      lane.service.refresh();
      await flushAgentSessionSync();
      assert.equal(
        lane.attempts(),
        1,
        "an ordinary tick inside the backoff window attempts nothing"
      );

      lane.service.noteCredentialsRefreshed();
      lane.service.refresh();
      await flushAgentSessionSync();
      assert.equal(
        lane.attempts(),
        2,
        "fresh credentials buy the attempt immediately, as the flat 30s used to"
      );
    }, NOW_MS);
  } finally {
    lane.service.stop();
  }
});

test("ISS-8610: a token renewal does NOT re-arm a lane that has GIVEN UP", async () => {
  const lane = unauthenticatedLane("target-401-renewal-no-rearm");

  try {
    await runWithMockedNow(async ({ advance }) => {
      lane.service.start();
      await flushAgentSessionSync();

      advance(SESSION_LANE_STALL_CEILING_MS + 1);
      lane.service.refresh();
      await flushAgentSessionSync();
      assert.equal(
        lane.attempts(),
        2,
        "the run crossed the ceiling and gave up"
      );

      lane.service.noteCredentialsRefreshed();
      lane.service.refresh();
      await flushAgentSessionSync();
      assert.equal(
        lane.attempts(),
        2,
        "a renewal clears the pacing it has a claim on and leaves the give-up standing"
      );

      lane.service.noteLaneRecoverySignal();
      lane.service.refresh();
      await flushAgentSessionSync();
      assert.equal(
        lane.attempts(),
        3,
        "a genuine identity transition still buys the one attempt"
      );
    }, NOW_MS);
  } finally {
    lane.service.stop();
  }
});

test("ISS-8610: a compute-target switch drops the held run instead of inheriting it", () => {
  const view = foldRunnerViewStub();
  let sourceKey: string | null = "source-a";
  view.sourceKey = () => sourceKey;
  const runners = createSessionFoldRunners(view);

  runners.deferLaneEnvironmental(["s1"], SyncReason.Unauthenticated);
  assert.equal(
    runners.heldEnvironmentally(),
    true,
    "the run it just opened holds its own lane"
  );

  sourceKey = null;
  assert.equal(
    runners.heldEnvironmentally(),
    true,
    "an unresolved key leaves the run alone"
  );

  sourceKey = "source-b";
  assert.equal(
    runners.heldEnvironmentally(),
    false,
    "but a different target is a different lane, and it is not held"
  );
  assert.equal(
    view.nextRetryAfterMs.size,
    0,
    "and the previous identity's deadlines went with the run"
  );
});

test("ISS-8610: a capability renegotiation on the same target does not reopen the run", () => {
  const view = foldRunnerViewStub();
  const TARGET = "target-renegotiates";
  let sourceKey: string | null = buildAgentSessionSyncSourceKey(TARGET);
  view.sourceKey = () => sourceKey;
  const runners = createSessionFoldRunners(view);

  runners.deferLaneEnvironmental(["s1"], SyncReason.Unauthenticated);
  assert.equal(
    runners.heldEnvironmentally(),
    true,
    "the run it just opened holds its own lane"
  );

  sourceKey = buildAgentSessionSyncSourceKey(TARGET, true);
  assert.notEqual(
    sourceKey,
    buildAgentSessionSyncSourceKey(TARGET),
    "the renegotiation really does change the source key"
  );
  assert.equal(
    runners.heldEnvironmentally(),
    true,
    "but the same target is the same lane, and the run survives it"
  );
  assert.equal(
    view.nextRetryAfterMs.size,
    1,
    "and the deferral the run is holding survives with it"
  );
});

test("ISS-8610: an identity reset keeps the run across a same-target rekey and drops it across a real switch", () => {
  const view = foldRunnerViewStub();
  const TARGET = "target-rekey-reset";
  let sourceKey: string | null = buildAgentSessionSyncSourceKey(TARGET);
  view.sourceKey = () => sourceKey;
  const runners = createSessionFoldRunners(view);

  const opened = runners.deferLaneEnvironmental(
    ["s1"],
    SyncReason.Unauthenticated
  );
  sourceKey = buildAgentSessionSyncSourceKey(TARGET, true);
  runners.resetForIdentity();
  const afterRekey = runners.deferLaneEnvironmental(
    ["s1"],
    SyncReason.Unauthenticated
  );
  assert.equal(
    afterRekey.opened,
    false,
    "a same-target rekey keeps the open run rather than starting a fresh day"
  );
  assert.equal(
    afterRekey.stalledSinceMs,
    opened.stalledSinceMs,
    "still anchored to the original run's start"
  );

  sourceKey = buildAgentSessionSyncSourceKey("target-rekey-reset-other");
  runners.resetForIdentity();
  const afterSwitch = runners.deferLaneEnvironmental(
    ["s1"],
    SyncReason.Unauthenticated
  );
  assert.equal(
    afterSwitch.opened,
    true,
    "but a genuine target switch still drops the run, so the new lane serves no part of the old one's sentence"
  );
});

test("ISS-8610: a run opened with no compute target releases when one resolves, without reopening the ceiling", () => {
  const view = foldRunnerViewStub();
  let sourceKey: string | null = null;
  view.sourceKey = () => sourceKey;
  const runners = createSessionFoldRunners(view);

  const opened = runners.deferLaneEnvironmental(
    ["s1"],
    SyncReason.Unauthenticated
  );
  assert.equal(
    runners.heldEnvironmentally(),
    true,
    "held while there is no target to send to"
  );

  sourceKey = buildAgentSessionSyncSourceKey("target-resolved");
  assert.equal(
    runners.heldEnvironmentally(),
    false,
    "a resolved target ends the pacing window, so this tick runs"
  );

  const continued = runners.deferLaneEnvironmental(
    ["s1"],
    SyncReason.Unauthenticated
  );
  assert.equal(
    continued.opened,
    false,
    "and the next failure continues the SAME run rather than opening a fresh ceiling"
  );
  assert.equal(
    continued.stalledSinceMs,
    opened.stalledSinceMs,
    "anchored to the original run's start"
  );
});
