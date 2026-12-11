import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, expect, it, test, vi } from "vitest";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import type { AgentSessionSyncServiceOptions } from "../src/main/agent-sync/agent-session-sync-service-options.js";
import type {
  AgentComponentCursorRow,
  AgentSessionSyncSource,
  PersistedSyncState,
} from "../src/main/agent-sync/agent-session-sync-source.js";
import { LaneEnvironmentalDeferGate } from "../src/main/sync/lane-environmental-defer.js";
import {
  LaneGiveUpStampDefect,
  LaneReArmTrigger,
  laneGiveUpReached,
  laneGiveUpState,
  laneReArmDelayMs,
  laneReArmed,
  readLaneGiveUpStamp,
} from "../src/shared/lane-give-up.js";
import {
  LANE_STALL_CEILING_MS,
  LANE_STALL_MAX_RETRY_MS,
  LANE_STALL_RETRY_FLOOR_MS,
} from "../src/shared/lane-stall-clock.js";
import {
  acceptedResult,
  flush,
  laneFailureResult,
  syncedFor,
} from "./agent-session-sync-component-test-utils.js";

const MINUTE_MS = 60_000;
const NOW_MS = 1_800_000_000_000;
const ROW_SEEN_AT = "2026-07-20T10:00:00.000Z";

describe("lane-give-up primitive", () => {
  it("gives up at the SHARED ceiling and not one millisecond earlier", () => {
    const base = { gaveUpAtMs: null, stalledSinceMs: NOW_MS };
    expect(
      laneGiveUpReached({ ...base, nowMs: NOW_MS + LANE_STALL_CEILING_MS - 1 })
    ).toBe(false);
    expect(
      laneGiveUpReached({ ...base, nowMs: NOW_MS + LANE_STALL_CEILING_MS })
    ).toBe(true);
  });

  it("never gives up on a run whose origin is unknown", () => {
    expect(
      laneGiveUpReached({
        stalledSinceMs: null,
        gaveUpAtMs: null,
        nowMs: NOW_MS + 10 * LANE_STALL_CEILING_MS,
      })
    ).toBe(false);
  });

  it("anchors the stamp to the FIRST give-up, not to the latest failure", () => {
    const state = laneGiveUpState({
      stalledSinceMs: NOW_MS,
      gaveUpAtMs: NOW_MS + LANE_STALL_CEILING_MS,
      nowMs: NOW_MS + 3 * LANE_STALL_CEILING_MS,
    });
    expect(state.givenUp).toBe(true);
    expect(state.gaveUpAtMs).toBe(NOW_MS + LANE_STALL_CEILING_MS);
    expect(state.elapsedMs).toBe(2 * LANE_STALL_CEILING_MS);
  });

  it("reports the stamp a fresh give-up should persist", () => {
    const state = laneGiveUpState({
      stalledSinceMs: NOW_MS,
      gaveUpAtMs: null,
      nowMs: NOW_MS + LANE_STALL_CEILING_MS,
    });
    expect(state.givenUp).toBe(true);
    expect(state.gaveUpAtMs).toBe(NOW_MS + LANE_STALL_CEILING_MS);
  });

  it("widens the re-arm window from the schedule floor to its cap", () => {
    expect(laneReArmDelayMs(1)).toBe(LANE_STALL_RETRY_FLOOR_MS);
    expect(laneReArmDelayMs(2)).toBe(2 * LANE_STALL_RETRY_FLOOR_MS);
    expect(laneReArmDelayMs(3)).toBe(4 * LANE_STALL_RETRY_FLOOR_MS);
    expect(laneReArmDelayMs(99)).toBe(LANE_STALL_CEILING_MS);
  });

  it("re-arms on the WINDOW with no event at all, and names which door opened", () => {
    const base = { gaveUpAtMs: NOW_MS, giveUpCount: 1, eventFired: false };
    expect(
      laneReArmed({ ...base, nowMs: NOW_MS + LANE_STALL_RETRY_FLOOR_MS - 1 })
    ).toBe(null);
    expect(
      laneReArmed({ ...base, nowMs: NOW_MS + LANE_STALL_RETRY_FLOOR_MS })
    ).toBe(LaneReArmTrigger.Window);
  });

  it("lets an EVENT outrank the window it has not yet reached", () => {
    expect(
      laneReArmed({
        gaveUpAtMs: NOW_MS,
        giveUpCount: 1,
        nowMs: NOW_MS + 1,
        eventFired: true,
      })
    ).toBe(LaneReArmTrigger.Event);
  });

  it("re-arms nothing on a lane that never gave up", () => {
    // answering here would make every sign-in a licence to ignore the ladder.
    expect(
      laneReArmed({
        gaveUpAtMs: null,
        giveUpCount: 0,
        nowMs: NOW_MS,
        eventFired: true,
      })
    ).toBe(null);
  });
});

describe("LaneEnvironmentalDeferGate give-up", () => {
  it("enters the give-up state at the ceiling and reports the stamp to persist", () => {
    const gate = new LaneEnvironmentalDeferGate();
    const opened = gate.noteEnvironmentalFailure(NOW_MS);
    expect(opened.givenUp).toBe(false);
    expect(opened.gaveUpAtMs).toBe(null);
    expect(gate.isGivenUp(NOW_MS + MINUTE_MS)).toBe(false);

    const ceiling = NOW_MS + LANE_STALL_CEILING_MS;
    const gaveUp = gate.noteEnvironmentalFailure(ceiling);
    expect(gaveUp.givenUp).toBe(true);
    expect(gaveUp.gaveUpAtMs).toBe(ceiling);
    expect(gate.giveUpStampMs()).toBe(ceiling);
    expect(gate.isGivenUp(ceiling)).toBe(true);
  });

  it("re-arms on the widening window with no event, then re-stamps and widens", () => {
    const gate = new LaneEnvironmentalDeferGate();
    gate.noteEnvironmentalFailure(NOW_MS);
    const ceiling = NOW_MS + LANE_STALL_CEILING_MS;
    gate.noteEnvironmentalFailure(ceiling);

    expect(gate.isGivenUp(ceiling + LANE_STALL_RETRY_FLOOR_MS - 1)).toBe(true);
    const firstDoor = ceiling + LANE_STALL_RETRY_FLOOR_MS;
    expect(gate.isGivenUp(firstDoor)).toBe(false);
    expect(gate.reArmTrigger(firstDoor)).toBe(LaneReArmTrigger.Window);

    const spent = gate.noteEnvironmentalFailure(firstDoor);
    expect(spent.givenUp).toBe(true);
    expect(spent.gaveUpAtMs).toBe(firstDoor);
    expect(gate.isGivenUp(firstDoor + LANE_STALL_RETRY_FLOOR_MS)).toBe(true);
    expect(gate.isGivenUp(firstDoor + 2 * LANE_STALL_RETRY_FLOOR_MS)).toBe(
      false
    );
  });

  it("buys exactly ONE attempt on a recovery signal, then re-stamps", () => {
    const gate = new LaneEnvironmentalDeferGate();
    gate.noteEnvironmentalFailure(NOW_MS);
    const ceiling = NOW_MS + LANE_STALL_CEILING_MS;
    gate.noteEnvironmentalFailure(ceiling);
    expect(gate.isGivenUp(ceiling + 1)).toBe(true);

    expect(gate.noteRecoverySignal()).toBe(true);
    expect(gate.isGivenUp(ceiling + 1)).toBe(false);

    const spent = gate.noteEnvironmentalFailure(ceiling + 1);
    expect(spent.givenUp).toBe(true);
    expect(gate.isGivenUp(ceiling + 2)).toBe(true);
  });

  it("re-arms nothing when the lane has not given up", () => {
    const gate = new LaneEnvironmentalDeferGate();
    gate.noteEnvironmentalFailure(NOW_MS);
    expect(gate.noteRecoverySignal()).toBe(false);
    expect(gate.isDeferred(NOW_MS + MINUTE_MS)).toBe(true);
  });

  it("ends the give-up when the lane is ANSWERED", () => {
    const gate = new LaneEnvironmentalDeferGate();
    gate.noteEnvironmentalFailure(NOW_MS);
    const ceiling = NOW_MS + LANE_STALL_CEILING_MS;
    gate.noteEnvironmentalFailure(ceiling);
    gate.noteLaneAnswered();
    expect(gate.isGivenUp(ceiling + 1)).toBe(false);
    expect(gate.giveUpStampMs()).toBe(null);

    const reopened = gate.noteEnvironmentalFailure(ceiling + MINUTE_MS);
    expect(reopened.givenUp).toBe(false);
  });

  it("resumes a give-up hydrated from the durable stamp", () => {
    const gate = new LaneEnvironmentalDeferGate();
    gate.hydrateGiveUp(NOW_MS, NOW_MS);
    expect(gate.isGivenUp(NOW_MS + 1)).toBe(true);
    expect(gate.giveUpStampMs()).toBe(NOW_MS);
  });

  it("adopts nothing from an unreadable stamp", () => {
    const gate = new LaneEnvironmentalDeferGate();
    gate.hydrateGiveUp(Number.NaN, NOW_MS);
    expect(gate.isGivenUp(NOW_MS)).toBe(false);
    expect(gate.giveUpStampMs()).toBe(null);
  });

  it("keeps the WINDOW door reachable after hydrating a FUTURE stamp", () => {
    const gate = new LaneEnvironmentalDeferGate();
    gate.hydrateGiveUp(NOW_MS + 90 * 24 * 60 * MINUTE_MS, NOW_MS);

    expect(gate.giveUpStampMs()).toBe(NOW_MS);
    expect(gate.isGivenUp(NOW_MS)).toBe(true);
    expect(gate.isGivenUp(NOW_MS + LANE_STALL_RETRY_FLOOR_MS)).toBe(false);
    expect(gate.reArmTrigger(NOW_MS + LANE_STALL_RETRY_FLOOR_MS)).toBe(
      LaneReArmTrigger.Window
    );
  });

  it("normalizes a FUTURE stamp into the state its owner persists", () => {
    const state = laneGiveUpState({
      stalledSinceMs: NOW_MS,
      gaveUpAtMs: NOW_MS + LANE_STALL_CEILING_MS,
      nowMs: NOW_MS,
    });
    expect(state.givenUp).toBe(true);
    expect(state.gaveUpAtMs).toBe(NOW_MS);
    expect(state.elapsedMs).toBe(0);
  });

  it("reads a stored stamp, and says which stored values are not measurements", () => {
    expect(readLaneGiveUpStamp(undefined, NOW_MS)).toEqual({
      gaveUpAtMs: null,
      storedMs: null,
      defect: null,
    });
    expect(readLaneGiveUpStamp("not-a-date", NOW_MS)).toEqual({
      gaveUpAtMs: null,
      storedMs: null,
      defect: LaneGiveUpStampDefect.Unreadable,
    });
    const pastMs = NOW_MS - MINUTE_MS;
    expect(readLaneGiveUpStamp(new Date(pastMs).toISOString(), NOW_MS)).toEqual(
      {
        gaveUpAtMs: pastMs,
        storedMs: pastMs,
        defect: null,
      }
    );
    const futureMs = NOW_MS + MINUTE_MS;
    expect(
      readLaneGiveUpStamp(new Date(futureMs).toISOString(), NOW_MS)
    ).toEqual({
      gaveUpAtMs: NOW_MS,
      storedMs: futureMs,
      defect: LaneGiveUpStampDefect.Future,
    });
  });
});

type ComponentLaneProbe = {
  options: AgentSessionSyncServiceOptions;
  sends: string[][];
  cursorWrites: string[];
  giveUpWrites: (string | null)[];
};

function componentLaneProbe(
  send: () => ReturnType<typeof laneFailureResult>,
  persisted: PersistedSyncState = {
    observedTopUpdatedAt: null,
    observedIdsAtTopUpdatedAt: [],
    deadLetteredIds: [],
  }
): ComponentLaneProbe {
  const rows: AgentComponentCursorRow[] = [
    { id: "a", last_seen_at: ROW_SEEN_AT },
  ];
  const sends: string[][] = [];
  const cursorWrites: string[] = [];
  const giveUpWrites: (string | null)[] = [];
  const source: Pick<
    AgentSessionSyncSource,
    "loadSyncState" | "advanceSyncState" | "recordLaneRun"
  > = {
    loadSyncState: () => persisted,
    advanceSyncState: (_key, state) => {
      cursorWrites.push(state.observedTopUpdatedAt ?? "");
    },
    recordLaneRun: (_key, run) => {
      giveUpWrites.push(run.laneGaveUpAt);
    },
  };
  return {
    sends,
    cursorWrites,
    giveUpWrites,
    options: {
      isHttpReady: () => true,
      getSource: () => source as AgentSessionSyncSource,
      getSyncComputeTargetId: () => "target-give-up",
      sendBatch: () => Promise.resolve({ accepted: true }),
      listComponentCursorRows: (sinceTs, sinceId) =>
        Promise.resolve(
          rows.filter(
            (r) =>
              (r.last_seen_at ?? "") > sinceTs ||
              ((r.last_seen_at ?? "") === sinceTs && r.id > sinceId)
          )
        ),
      loadComponentRows: (ids) =>
        Promise.resolve(ids.map((id) => syncedFor(id, ROW_SEEN_AT))),
      sendComponents: (payload) => {
        sends.push(payload.components.map((c) => c.externalId));
        return Promise.resolve(send());
      },
    },
  };
}

async function driveToGiveUp(
  service: AgentSessionSyncService,
  probe: ComponentLaneProbe
): Promise<number> {
  service.start();
  await flush();
  const afterOpen: number = probe.sends.length;
  if (afterOpen !== 1) {
    throw new Error(
      `fixture: the first tick should send once, sent ${afterOpen}`
    );
  }
  const ceiling = NOW_MS + LANE_STALL_CEILING_MS;
  vi.setSystemTime(ceiling);
  service.refresh();
  await flush();
  const afterCeiling: number = probe.sends.length;
  if (afterCeiling !== 2) {
    throw new Error(
      `fixture: the run's last attempt should cross the ceiling, sent ${afterCeiling}`
    );
  }
  return ceiling;
}

describe("component-inventory lane give-up (PRD-699 invariant 5)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW_MS);
  });

  test("a lane that stays given up charges no owed row and never moves its cursor", async () => {
    const probe = componentLaneProbe(laneFailureResult);
    const service = new AgentSessionSyncService(probe.options);
    let at = await driveToGiveUp(service, probe);

    for (let cycle = 0; cycle < 4; cycle += 1) {
      at += LANE_STALL_MAX_RETRY_MS;
      vi.setSystemTime(at);
      service.refresh();
      await flush();
    }
    assert.ok(
      probe.sends.length > 3,
      "the same boundary failed more times than the dead-letter budget allows, so a lane that charged at the ceiling would have burned it"
    );
    assert.equal(
      service.getSyncProgress().deadLetteredComponents,
      0,
      "and yet nothing is dead-lettered: owed items are NOT charged (invariant 4)"
    );
    assert.deepEqual(
      probe.cursorWrites,
      [],
      "nor does the cursor move — a given-up sweep leaves it exactly where it is"
    );
  });

  test("the give-up OUTLIVES the backoff ladder that paced the run", async () => {
    const probe = componentLaneProbe(laneFailureResult);
    const service = new AgentSessionSyncService(probe.options);
    let at = await driveToGiveUp(service, probe);

    for (let cycle = 0; cycle < 4; cycle += 1) {
      at += LANE_STALL_MAX_RETRY_MS;
      vi.setSystemTime(at);
      service.refresh();
      await flush();
    }
    const sendsAtWidestLadderRung = probe.sends.length;
    assert.equal(
      sendsAtWidestLadderRung,
      6,
      "each cycle bought exactly ONE attempt, never a free-running retry"
    );

    vi.setSystemTime(at + LANE_STALL_MAX_RETRY_MS);
    service.refresh();
    await flush();
    assert.equal(
      probe.sends.length,
      sendsAtWidestLadderRung,
      "the ladder's cap has elapsed and the lane is STILL held — by the give-up"
    );

    vi.setSystemTime(at + 2 * LANE_STALL_MAX_RETRY_MS);
    service.refresh();
    await flush();
    assert.equal(
      probe.sends.length,
      sendsAtWidestLadderRung + 1,
      "and it is a widened window, not a permanent stop"
    );
  });

  test("stamps the give-up durably, so it survives the process", async () => {
    const probe = componentLaneProbe(laneFailureResult);
    const service = new AgentSessionSyncService(probe.options);
    const ceiling = await driveToGiveUp(service, probe);

    assert.deepEqual(
      probe.giveUpWrites.filter((gaveUpAt) => gaveUpAt !== null),
      [new Date(ceiling).toISOString()],
      "the give-up instant reaches sync_state.lane_gave_up_at exactly once"
    );
  });

  test("a relaunch inside the outage resumes the give-up instead of restarting the clock", async () => {
    const probe = componentLaneProbe(laneFailureResult, {
      observedTopUpdatedAt: null,
      observedIdsAtTopUpdatedAt: [],
      deadLetteredIds: [],
      laneGaveUpAt: new Date(NOW_MS - MINUTE_MS).toISOString(),
    });
    const service = new AgentSessionSyncService(probe.options);

    service.start();
    await flush();
    assert.equal(
      probe.sends.length,
      0,
      "a relaunched given-up lane sends NOTHING on its first tick"
    );
    let at = NOW_MS;
    for (let cycle = 0; cycle < 4; cycle += 1) {
      at += LANE_STALL_MAX_RETRY_MS;
      vi.setSystemTime(at);
      service.refresh();
      await flush();
    }
    const sendsSoFar = probe.sends.length;

    vi.setSystemTime(at + LANE_STALL_MAX_RETRY_MS);
    service.refresh();
    await flush();
    assert.equal(
      probe.sends.length,
      sendsSoFar,
      "held past the ladder's cap only five hours in — the give-up came off disk, not from a 24h run this process served"
    );
    assert.ok(
      at + LANE_STALL_MAX_RETRY_MS - NOW_MS < LANE_STALL_CEILING_MS,
      "and the case never let a fresh in-memory run reach its own ceiling"
    );
  });

  test("a recovery signal re-arms the lane and it drains", async () => {
    let accepted = false;
    const probe = componentLaneProbe(() =>
      accepted ? acceptedResult() : laneFailureResult()
    );
    const service = new AgentSessionSyncService(probe.options);
    const ceiling = await driveToGiveUp(service, probe);

    service.refresh();
    await flush();
    assert.equal(
      probe.sends.length,
      2,
      "given up: an ordinary tick does nothing"
    );

    accepted = true;
    service.noteLaneRecoverySignal();
    service.refresh();
    await flush();
    assert.equal(probe.sends.length, 3, "the recovery signal buys one attempt");
    assert.deepEqual(
      probe.cursorWrites,
      [ROW_SEEN_AT],
      "which succeeds, so the lane drains and the cursor finally advances"
    );
    assert.equal(
      probe.giveUpWrites.at(-1),
      null,
      "and the durable give-up is cleared, not left behind on a healthy lane"
    );
    vi.setSystemTime(ceiling + MINUTE_MS);
    service.refresh();
    await flush();
    assert.equal(probe.sends.length, 3, "drained: nothing left to send");
  });

  test("the lane recovers with NO event at all — time alone re-arms it", async () => {
    let accepted = false;
    const probe = componentLaneProbe(() =>
      accepted ? acceptedResult() : laneFailureResult()
    );
    const service = new AgentSessionSyncService(probe.options);
    const ceiling = await driveToGiveUp(service, probe);

    accepted = true;
    vi.setSystemTime(ceiling + LANE_STALL_MAX_RETRY_MS);
    service.refresh();
    await flush();
    assert.equal(
      probe.sends.length,
      3,
      "the window opened on its own, so the lane attempted again unprompted"
    );
    assert.deepEqual(probe.cursorWrites, [ROW_SEEN_AT], "and it drains");
    assert.equal(
      probe.giveUpWrites.at(-1),
      null,
      "and the durable give-up is cleared once the lane answers"
    );
  });
});
