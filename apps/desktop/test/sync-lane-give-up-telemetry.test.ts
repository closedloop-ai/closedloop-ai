import {
  LaneGiveUpSource,
  SyncLane,
  SyncReason,
} from "@closedloop-ai/telemetry-contract/sync";
import { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ComponentLaneGiveUp } from "../src/main/agent-sync/agent-component-lane-give-up.js";
import type { AgentComponentSyncLaneOptions } from "../src/main/agent-sync/agent-component-sync-lane-contract.js";
import { createOutboxWriters } from "../src/main/agent-sync/agent-session-outbox-writers.js";
import { SESSION_LANE_STALL_CEILING_MS } from "../src/main/agent-sync/agent-session-sync-backoff-policy.js";
import { AgentComponentSyncLane } from "../src/main/agent-sync/agent-session-sync-component-lane.js";
import {
  applyLaneStallFold,
  type LaneStallFoldDeps,
  SessionEnvironmentalDeferClass,
} from "../src/main/agent-sync/agent-session-sync-lane-stall-fold.js";
import { createTransitionLogger } from "../src/main/diagnostics/component-sync-diagnostics.js";
import { LaneEnvironmentalDeferGate } from "../src/main/sync/lane-environmental-defer.js";
import { clearSyncLaneGiveUpAnnouncement } from "../src/main/telemetry/sync-lane-give-up-telemetry.js";
import type { EnrichedTelemetryEvent } from "../src/main/telemetry/telemetry-service.js";
import { laneReArmDelayMs } from "../src/shared/lane-give-up.js";
import {
  DEFAULT_LANE_STALL_SCHEDULE,
  laneStallRetryMs,
} from "../src/shared/lane-stall-clock.js";
import {
  laneFailureResult,
  syncedFor,
} from "./agent-session-sync-component-test-utils.js";
import {
  type GiveUpTelemetryCapture,
  installGiveUpTelemetryCapture,
  resetGiveUpTelemetryCapture,
} from "./sync-lane-give-up-telemetry-fixtures.js";

const GAVE_UP = "sync.lane.gave_up";
const REARMED = "sync.lane.rearmed";
const ORIGIN_MS = Date.parse("2026-08-20T00:00:00.000Z");
const PAST_CEILING_MS = ORIGIN_MS + DEFAULT_LANE_STALL_SCHEDULE.ceilingMs + 1;
const PACED_UNTIL_MS =
  PAST_CEILING_MS + laneStallRetryMs(DEFAULT_LANE_STALL_SCHEDULE.ceilingMs + 1);
const SOURCE_KEY = "agent_components:target-a";

let capture: GiveUpTelemetryCapture;

function categoriesOf(category: string): EnrichedTelemetryEvent[] {
  return capture.categoriesOf(category);
}

function setDeliverable(deliverable: boolean): void {
  capture.setDeliverable(deliverable);
}

function makeComponentGiveUp(): {
  gate: LaneEnvironmentalDeferGate;
  giveUp: ComponentLaneGiveUp;
} {
  const gate = new LaneEnvironmentalDeferGate();
  const giveUp = new ComponentLaneGiveUp({
    gate,
    getSource: () => null,
    diag: createTransitionLogger("test-give-up"),
  });
  return { gate, giveUp };
}

function failAt(
  gate: LaneEnvironmentalDeferGate,
  giveUp: ComponentLaneGiveUp,
  nowMs: number,
  reason: SyncReason = SyncReason.TransportError
): void {
  giveUp.noteEnvironmentalOutcome(gate.noteEnvironmentalFailure(nowMs), reason);
}

function makeFoldDeps(
  stalledSinceMsById: Map<string, number>,
  queued: { incremental: number; backfill: number } = {
    incremental: 0,
    backfill: 0,
  },
  noteLaneGiveUp: (gaveUpAtMs: number, reason: SyncReason) => void = () =>
    undefined
): LaneStallFoldDeps {
  return {
    nextRetryAfterMs: new Map<string, number>(),
    clearFailureStateForId: (id) => {
      stalledSinceMsById.delete(id);
    },
    markDeadLettered: () => undefined,
    dequeue: () => undefined,
    recordOutboxStall: () => Promise.resolve(true),
    noteLaneGiveUp,
    queueSizes: () => ({ ...queued, deadLettered: 0 }),
    logWarn: () => undefined,
    logInfo: () => undefined,
    formatBytes: (bytes) => `${bytes}B`,
  };
}

beforeEach(() => {
  clearSyncLaneGiveUpAnnouncement(SyncLane.ComponentInventory);
  clearSyncLaneGiveUpAnnouncement(SyncLane.SessionMetadata);
  capture = installGiveUpTelemetryCapture();
});

afterEach(() => {
  resetGiveUpTelemetryCapture();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("component lane give-up cadence", () => {
  it("gives up ONCE, however many ticks ask whether it may attempt", () => {
    const { gate, giveUp } = makeComponentGiveUp();

    failAt(gate, giveUp, ORIGIN_MS);
    expect(categoriesOf(GAVE_UP)).toHaveLength(0);

    failAt(gate, giveUp, PAST_CEILING_MS, SyncReason.Unauthenticated);
    for (let tick = 1; tick <= 20; tick += 1) {
      expect(giveUp.holdTick(PAST_CEILING_MS + tick * 5000)).toBe(true);
    }

    const gaveUp = categoriesOf(GAVE_UP);
    expect(gaveUp).toHaveLength(1);
    expect(gaveUp[0]?.severity).toBe("error");
    expect(gaveUp[0]?.diagnostics?.syncLaneGaveUp).toEqual({
      lane: SyncLane.ComponentInventory,
      reason: SyncReason.Unauthenticated,
      source: LaneGiveUpSource.EnvironmentalGate,
      stalledForMs: DEFAULT_LANE_STALL_SCHEDULE.ceilingMs + 1,
    });
  });

  it("omits itemsOwed for a lane that keeps no queue, and says so", () => {
    const { gate, giveUp } = makeComponentGiveUp();

    failAt(gate, giveUp, ORIGIN_MS);
    failAt(gate, giveUp, PAST_CEILING_MS);

    const gaveUp = categoriesOf(GAVE_UP);
    expect(gaveUp[0]?.diagnostics?.syncLaneGaveUp?.itemsOwed).toBeUndefined();
    expect(gaveUp[0]?.message).toContain("keeps no item queue");
    expect(gaveUp[0]?.message).toContain("has stopped attempting");
  });

  it("re-arms ONCE and names the WINDOW door", () => {
    const { gate, giveUp } = makeComponentGiveUp();
    failAt(gate, giveUp, ORIGIN_MS);
    failAt(gate, giveUp, PAST_CEILING_MS);

    for (let tick = 0; tick < 5; tick += 1) {
      const atMs = PACED_UNTIL_MS + tick * 5000;
      expect(giveUp.holdTick(atMs)).toBe(false);
      giveUp.noteSendAttempt(atMs);
    }

    const reArmed = categoriesOf(REARMED);
    expect(reArmed).toHaveLength(1);
    expect(reArmed[0]?.severity).toBe("info");
    expect(reArmed[0]?.diagnostics?.syncLaneReArmed).toEqual({
      lane: SyncLane.ComponentInventory,
      trigger: "window",
      gaveUpForMs: PACED_UNTIL_MS - PAST_CEILING_MS,
    });
    expect(reArmed[0]?.message).toContain("retry window ELAPSED");
  });

  it("names the EVENT door when a blocked precondition changed", () => {
    const { gate, giveUp } = makeComponentGiveUp();
    failAt(gate, giveUp, ORIGIN_MS);
    failAt(gate, giveUp, PAST_CEILING_MS);

    const insideWindowMs = PAST_CEILING_MS + 1000;
    expect(insideWindowMs).toBeLessThan(
      PAST_CEILING_MS + laneReArmDelayMs(1, DEFAULT_LANE_STALL_SCHEDULE)
    );
    expect(gate.noteRecoverySignal()).toBe(true);
    expect(giveUp.holdTick(insideWindowMs)).toBe(false);
    giveUp.noteSendAttempt(insideWindowMs);

    const reArmed = categoriesOf(REARMED);
    expect(reArmed).toHaveLength(1);
    expect(reArmed[0]?.diagnostics?.syncLaneReArmed?.trigger).toBe("event");
    expect(reArmed[0]?.message).toContain("precondition it was blocked on");
  });

  it("treats a re-armed attempt that fails again as a NEW give-up", () => {
    const { gate, giveUp } = makeComponentGiveUp();
    failAt(gate, giveUp, ORIGIN_MS);
    failAt(gate, giveUp, PAST_CEILING_MS);
    gate.noteRecoverySignal();
    giveUp.holdTick(PAST_CEILING_MS + 1000);
    giveUp.noteSendAttempt(PAST_CEILING_MS + 1000);

    failAt(gate, giveUp, PACED_UNTIL_MS + 2000, SyncReason.RateLimited);

    expect(categoriesOf(GAVE_UP)).toHaveLength(2);
    expect(categoriesOf(REARMED)).toHaveLength(1);
    expect(categoriesOf(GAVE_UP)[1]?.diagnostics?.syncLaneGaveUp?.reason).toBe(
      SyncReason.RateLimited
    );
  });

  it("RE-ATTEMPTS the announcement dropped at a shut send gate", () => {
    const { gate, giveUp } = makeComponentGiveUp();
    setDeliverable(false);
    failAt(gate, giveUp, ORIGIN_MS);
    failAt(gate, giveUp, PAST_CEILING_MS, SyncReason.TransportUnavailable);
    expect(categoriesOf(GAVE_UP)).toHaveLength(0);

    expect(giveUp.holdTick(PAST_CEILING_MS + 5000)).toBe(true);
    expect(categoriesOf(GAVE_UP)).toHaveLength(0);

    setDeliverable(true);
    expect(giveUp.holdTick(PAST_CEILING_MS + 10_000)).toBe(true);

    const gaveUp = categoriesOf(GAVE_UP);
    expect(gaveUp).toHaveLength(1);
    expect(gaveUp[0]?.diagnostics?.syncLaneGaveUp?.reason).toBe(
      SyncReason.TransportUnavailable
    );
    expect(gaveUp[0]?.diagnostics?.syncLaneGaveUp?.stalledForMs).toBe(
      PAST_CEILING_MS + 10_000 - ORIGIN_MS
    );

    giveUp.holdTick(PAST_CEILING_MS + 15_000);
    giveUp.holdTick(PAST_CEILING_MS + 20_000);
    expect(categoriesOf(GAVE_UP)).toHaveLength(1);
  });

  it("reports BOTH halves for an outage whose recovery succeeded", () => {
    const { gate, giveUp } = makeComponentGiveUp();
    setDeliverable(false);
    failAt(gate, giveUp, ORIGIN_MS);
    failAt(gate, giveUp, PAST_CEILING_MS);

    setDeliverable(true);
    giveUp.holdTick(PACED_UNTIL_MS);
    giveUp.noteSendAttempt(PACED_UNTIL_MS);

    expect(categoriesOf(GAVE_UP)).toHaveLength(1);
    expect(categoriesOf(REARMED)).toHaveLength(1);
  });

  it("reports NO recovery for a lane whose give-up was never announced", () => {
    const { gate, giveUp } = makeComponentGiveUp();

    failAt(gate, giveUp, ORIGIN_MS);
    expect(giveUp.holdTick(ORIGIN_MS + 5000)).toBe(false);
    giveUp.noteSendAttempt(ORIGIN_MS + 5000);

    expect(categoriesOf(REARMED)).toHaveLength(0);
    expect(categoriesOf(GAVE_UP)).toHaveLength(0);
  });

  it("ANNOUNCES a give-up resumed from the durable stamp, and answers it", () => {
    const { giveUp } = makeComponentGiveUp();

    const relaunchMs = PAST_CEILING_MS + 1000;
    giveUp.adoptPersisted(
      SOURCE_KEY,
      { laneGaveUpAt: new Date(PAST_CEILING_MS).toISOString() },
      relaunchMs
    );

    expect(giveUp.holdTick(relaunchMs)).toBe(true);

    const gaveUp = categoriesOf(GAVE_UP);
    expect(gaveUp).toHaveLength(1);
    expect(gaveUp[0]?.diagnostics?.syncLaneGaveUp).toEqual({
      lane: SyncLane.ComponentInventory,
      source: LaneGiveUpSource.EnvironmentalGate,
    });
    expect(gaveUp[0]?.message).toContain("cause UNKNOWN");

    const windowOpenedMs =
      relaunchMs + laneReArmDelayMs(1, DEFAULT_LANE_STALL_SCHEDULE);
    expect(giveUp.holdTick(windowOpenedMs)).toBe(false);
    giveUp.noteSendAttempt(windowOpenedMs);
    expect(categoriesOf(REARMED)).toHaveLength(1);
  });

  it("reports an UNMEASURED duration for the failure that re-opened the run", () => {
    const { gate, giveUp } = makeComponentGiveUp();

    const relaunchMs = PAST_CEILING_MS + 86_400_000;
    giveUp.adoptPersisted(
      SOURCE_KEY,
      { laneGaveUpAt: new Date(PAST_CEILING_MS).toISOString() },
      relaunchMs
    );

    failAt(gate, giveUp, relaunchMs, SyncReason.Unauthenticated);

    const gaveUp = categoriesOf(GAVE_UP);
    expect(gaveUp).toHaveLength(1);
    expect(
      Object.hasOwn(
        gaveUp[0]?.diagnostics?.syncLaneGaveUp ?? {},
        "stalledForMs"
      )
    ).toBe(false);
    expect(gaveUp[0]?.message).toContain("an UNMEASURED interval");
    expect(gaveUp[0]?.message).not.toContain("after 0min");
    expect(gaveUp[0]?.diagnostics?.syncLaneGaveUp?.reason).toBe(
      SyncReason.Unauthenticated
    );
  });

  it("drops the announcement on an identity switch WITHOUT claiming a recovery", () => {
    const { gate, giveUp } = makeComponentGiveUp();
    failAt(gate, giveUp, ORIGIN_MS);
    failAt(gate, giveUp, PAST_CEILING_MS);
    expect(categoriesOf(GAVE_UP)).toHaveLength(1);

    giveUp.clearIdentity();
    expect(categoriesOf(REARMED)).toHaveLength(0);

    const next = makeComponentGiveUp();
    failAt(next.gate, next.giveUp, PAST_CEILING_MS);
    failAt(next.gate, next.giveUp, PAST_CEILING_MS * 2);
    expect(categoriesOf(GAVE_UP)).toHaveLength(2);
  });
});

describe("component lane give-up wiring", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  function makeFailingLane(
    overrides: Partial<AgentComponentSyncLaneOptions> = {}
  ): AgentComponentSyncLane {
    const row = { id: "component-a", last_seen_at: "2026-08-01T00:00:00.000Z" };
    return new AgentComponentSyncLane(
      {
        getSource: () => ({}) as never,
        getSyncComputeTargetId: () => "target-a",
        listComponentCursorRows: () => Promise.resolve([row]),
        loadComponentRows: (ids) =>
          Promise.resolve(ids.map((id) => syncedFor(id, row.last_seen_at))),
        sendComponents: () => Promise.resolve(laneFailureResult()),
        ...overrides,
      },
      { getSourceStateGeneration: () => 1, isStarted: () => true }
    );
  }

  async function tickAt(lane: AgentComponentSyncLane, atMs: number) {
    vi.setSystemTime(new Date(atMs));
    await lane.syncOnce();
  }

  it("announces the give-up and its re-arm from the lane's own tick", async () => {
    const lane = makeFailingLane();

    await tickAt(lane, ORIGIN_MS);
    expect(categoriesOf(GAVE_UP)).toHaveLength(0);

    await tickAt(lane, PAST_CEILING_MS);
    expect(categoriesOf(GAVE_UP)).toHaveLength(1);

    await tickAt(lane, PAST_CEILING_MS + 5000);
    await tickAt(lane, PAST_CEILING_MS + 10_000);
    expect(categoriesOf(GAVE_UP)).toHaveLength(1);
    expect(categoriesOf(REARMED)).toHaveLength(0);

    await tickAt(lane, PACED_UNTIL_MS);

    const reArmed = categoriesOf(REARMED);
    expect(reArmed).toHaveLength(1);
    expect(reArmed[0]?.diagnostics?.syncLaneReArmed?.trigger).toBe("window");
  });

  it("stays silent while the PACING gate still holds the next attempt", async () => {
    const lane = makeFailingLane();
    await tickAt(lane, ORIGIN_MS);
    await tickAt(lane, PAST_CEILING_MS);
    expect(categoriesOf(GAVE_UP)).toHaveLength(1);

    const windowOpenedMs =
      PAST_CEILING_MS + laneReArmDelayMs(1, DEFAULT_LANE_STALL_SCHEDULE) + 1;
    expect(windowOpenedMs).toBeLessThan(PACED_UNTIL_MS);
    await tickAt(lane, windowOpenedMs);
    expect(categoriesOf(REARMED)).toHaveLength(0);

    await tickAt(lane, PACED_UNTIL_MS);
    expect(categoriesOf(REARMED)).toHaveLength(1);
  });

  it("stays silent on a tick that gates out before it can send", async () => {
    const row = { id: "component-a", last_seen_at: "2026-08-01T00:00:00.000Z" };
    let target = "target-a";
    let switchTargetDuringLoad = false;
    const lane = makeFailingLane({
      getSyncComputeTargetId: () => target,
      loadComponentRows: (ids) => {
        if (switchTargetDuringLoad) {
          target = "target-b";
        }
        return Promise.resolve(
          ids.map((id) => syncedFor(id, row.last_seen_at))
        );
      },
    });
    await tickAt(lane, ORIGIN_MS);
    await tickAt(lane, PAST_CEILING_MS);
    expect(categoriesOf(GAVE_UP)).toHaveLength(1);

    switchTargetDuringLoad = true;
    await tickAt(lane, PACED_UNTIL_MS);
    expect(categoriesOf(REARMED)).toHaveLength(0);

    switchTargetDuringLoad = false;
    target = "target-a";
    await tickAt(lane, PACED_UNTIL_MS + 5000);
    expect(categoriesOf(REARMED)).toHaveLength(1);
  });

  it("announces from the recovery send a drained install relies on", async () => {
    const lane = makeFailingLane({
      listComponentCursorRows: () => Promise.resolve([]),
      getSource: () =>
        ({
          loadSyncState: () => Promise.resolve({ deadLetteredIds: ["dl-a"] }),
        }) as never,
    });

    await tickAt(lane, ORIGIN_MS);
    await tickAt(lane, PAST_CEILING_MS);
    expect(categoriesOf(GAVE_UP)).toHaveLength(1);

    await tickAt(lane, PACED_UNTIL_MS);
    expect(categoriesOf(REARMED)).toHaveLength(1);
  });
});

describe("session lane give-up cadence", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(ORIGIN_MS + SESSION_LANE_STALL_CEILING_MS + 1));
  });

  async function foldPastCeiling(
    deps: LaneStallFoldDeps,
    stalledSinceMsById: Map<string, number>,
    id = "session-a"
  ): Promise<void> {
    await applyLaneStallFold(
      {
        ids: [id],
        syncMode: AgentSessionSyncMode.Incremental,
        payloadBytes: 1024,
        deferClass: SessionEnvironmentalDeferClass.IngestionFailed,
        attemptsById: new Map(),
        stalledSinceMsById,
      },
      deps
    );
  }

  it("gives up once across repeated folds, carrying the reason and the remainder", async () => {
    const clocks = new Map([["session-a", ORIGIN_MS]]);
    const deps = makeFoldDeps(clocks, { incremental: 4, backfill: 7 });

    await foldPastCeiling(deps, clocks);
    await foldPastCeiling(
      deps,
      new Map([["session-b", ORIGIN_MS]]),
      "session-b"
    );
    await foldPastCeiling(
      deps,
      new Map([["session-c", ORIGIN_MS]]),
      "session-c"
    );

    const gaveUp = categoriesOf(GAVE_UP);
    expect(gaveUp).toHaveLength(1);
    expect(gaveUp[0]?.diagnostics?.syncLaneGaveUp).toEqual({
      lane: SyncLane.SessionMetadata,
      reason: SyncReason.IngestionFailed,
      source: LaneGiveUpSource.RowCeiling,
      stalledForMs: SESSION_LANE_STALL_CEILING_MS + 1,
      itemsOwed: 11,
      deadLetteredCount: 1,
    });
  });

  it("says the lane KEEPS ATTEMPTING and names what the ceiling abandoned", async () => {
    const clocks = new Map([["session-a", ORIGIN_MS]]);
    await foldPastCeiling(
      makeFoldDeps(clocks, { incremental: 2, backfill: 0 }),
      clocks
    );

    const message = categoriesOf(GAVE_UP)[0]?.message ?? "";
    expect(message).toContain("KEEPS ATTEMPTING");
    expect(message).not.toContain("has stopped attempting");
    expect(message).not.toContain("no longer trying");
    expect(message).toContain("1 ABANDONED to the dead-letter ledger");
  });

  it("announces a SECOND identity's give-up instead of folding it into the first", async () => {
    let sourceKey = "agent_sessions:target-a";
    const writers = createOutboxWriters(() => ({ sourceKey, source: null }));
    const gate = new LaneEnvironmentalDeferGate();
    const clocksA = new Map([["session-a", ORIGIN_MS]]);
    await foldPastCeiling(
      makeFoldDeps(clocksA, undefined, (gaveUpAtMs, reason) =>
        writers.laneRun.noteRowCeilingGiveUp(gate, gaveUpAtMs, reason)
      ),
      clocksA
    );
    expect(categoriesOf(GAVE_UP)).toHaveLength(1);

    sourceKey = "agent_sessions:target-b";
    writers.laneRun.clearIdentity();
    const clocksB = new Map([["session-b", ORIGIN_MS]]);
    await foldPastCeiling(
      makeFoldDeps(clocksB, undefined, (gaveUpAtMs, reason) =>
        writers.laneRun.noteRowCeilingGiveUp(gate, gaveUpAtMs, reason)
      ),
      clocksB,
      "session-b"
    );

    expect(categoriesOf(GAVE_UP)).toHaveLength(2);
    expect(categoriesOf(REARMED)).toHaveLength(0);
  });

  it("ANNOUNCES the gate's own give-up when it happens, once per transition", () => {
    const writers = createOutboxWriters(() => ({
      sourceKey: "agent_sessions:target-live-gate",
      source: null,
    }));
    const gate = new LaneEnvironmentalDeferGate();
    const failAtMs = (nowMs: number): void =>
      writers.laneRun.noteEnvironmentalOutcome(
        gate,
        gate.noteEnvironmentalFailure(nowMs),
        SyncReason.Unauthenticated
      );

    failAtMs(ORIGIN_MS);
    expect(categoriesOf(GAVE_UP)).toHaveLength(0);

    failAtMs(PAST_CEILING_MS);
    const gaveUp = categoriesOf(GAVE_UP);
    expect(gaveUp).toHaveLength(1);
    expect(gaveUp[0]?.diagnostics?.syncLaneGaveUp).toEqual({
      lane: SyncLane.SessionMetadata,
      reason: SyncReason.Unauthenticated,
      source: LaneGiveUpSource.EnvironmentalGate,
      stalledForMs: PAST_CEILING_MS - ORIGIN_MS,
    });
    expect(gaveUp[0]?.message).toContain("has stopped attempting");
    expect(gaveUp[0]?.message).not.toContain("KEEPS ATTEMPTING");

    failAtMs(PAST_CEILING_MS + 5000);
    expect(categoriesOf(GAVE_UP)).toHaveLength(1);
  });

  it("counts a RESUMED give-up and the failures into that same run as one", () => {
    const writers = createOutboxWriters(() => ({
      sourceKey: "agent_sessions:target-resumed-then-live",
      source: null,
    }));
    const gate = new LaneEnvironmentalDeferGate();

    writers.laneRun.adopt(
      gate,
      {
        laneStalledSince: new Date(ORIGIN_MS).toISOString(),
        laneGaveUpAt: new Date(PAST_CEILING_MS).toISOString(),
        laneGaveUpReason: SyncReason.Unauthenticated,
        laneGaveUpSource: LaneGiveUpSource.EnvironmentalGate,
      },
      Date.now()
    );
    expect(categoriesOf(GAVE_UP)).toHaveLength(1);

    writers.laneRun.noteEnvironmentalOutcome(
      gate,
      gate.noteEnvironmentalFailure(Date.now()),
      SyncReason.Unauthenticated
    );

    expect(categoriesOf(GAVE_UP)).toHaveLength(1);
  });

  it("reports no give-up for a fold that has not reached the ceiling", async () => {
    vi.setSystemTime(new Date(ORIGIN_MS + 60_000));
    const clocks = new Map([["session-a", ORIGIN_MS]]);
    await foldPastCeiling(makeFoldDeps(clocks), clocks);

    expect(categoriesOf(GAVE_UP)).toHaveLength(0);
  });

  it("answers the give-up when the lane ANSWERS, with no door named", async () => {
    const clocks = new Map([["session-a", ORIGIN_MS]]);
    await foldPastCeiling(makeFoldDeps(clocks), clocks);
    expect(categoriesOf(GAVE_UP)).toHaveLength(1);

    const writers = createOutboxWriters(() => ({
      sourceKey: SOURCE_KEY,
      source: null,
    }));
    writers.laneRun.clear();
    writers.laneRun.clear();

    const reArmed = categoriesOf(REARMED);
    expect(reArmed).toHaveLength(1);
    expect(reArmed[0]?.diagnostics?.syncLaneReArmed).toEqual({
      lane: SyncLane.SessionMetadata,
    });
    expect(reArmed[0]?.message).toContain("because the lane ANSWERED");
  });

  it("ANNOUNCES a give-up RESUMED from the durable stamp, and answers it", () => {
    const writers = createOutboxWriters(() => ({
      sourceKey: "agent_sessions:target-a",
      source: null,
    }));

    writers.laneRun.adopt(
      new LaneEnvironmentalDeferGate(),
      { laneGaveUpAt: new Date(ORIGIN_MS).toISOString() },
      Date.now()
    );

    const gaveUp = categoriesOf(GAVE_UP);
    expect(gaveUp).toHaveLength(1);
    expect(gaveUp[0]?.diagnostics?.syncLaneGaveUp).toEqual({
      lane: SyncLane.SessionMetadata,
      source: LaneGiveUpSource.RowCeiling,
    });
    expect(gaveUp[0]?.message).toContain("cause UNKNOWN");
    expect(gaveUp[0]?.message).toContain("still owed is UNMEASURED");
    expect(gaveUp[0]?.message).not.toContain("keeps no item queue");

    writers.laneRun.clear();
    expect(categoriesOf(REARMED)).toHaveLength(1);
  });

  it("reads a resumed session GATE give-up as TERMINAL, with its cause and its real age", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(PAST_CEILING_MS));
    const writers = createOutboxWriters(() => ({
      sourceKey: "agent_sessions:target-resumed-gate",
      source: null,
    }));

    writers.laneRun.adopt(
      new LaneEnvironmentalDeferGate(),
      {
        laneStalledSince: new Date(ORIGIN_MS).toISOString(),
        laneGaveUpAt: new Date(PAST_CEILING_MS).toISOString(),
        laneGaveUpReason: SyncReason.Unauthenticated,
        laneGaveUpSource: LaneGiveUpSource.EnvironmentalGate,
      },
      Date.now()
    );

    const gaveUp = categoriesOf(GAVE_UP);
    expect(gaveUp).toHaveLength(1);
    expect(gaveUp[0]?.diagnostics?.syncLaneGaveUp).toEqual({
      lane: SyncLane.SessionMetadata,
      reason: SyncReason.Unauthenticated,
      source: LaneGiveUpSource.EnvironmentalGate,
      stalledForMs: PAST_CEILING_MS - ORIGIN_MS,
    });
    expect(gaveUp[0]?.message).toContain("has stopped attempting");
    expect(gaveUp[0]?.message).not.toContain("KEEPS ATTEMPTING");
    expect(gaveUp[0]?.message).not.toContain("cause UNKNOWN");
  });

  it("claims NEITHER session sentence for a producer this build does not know", () => {
    const writers = createOutboxWriters(() => ({
      sourceKey: "agent_sessions:target-foreign-producer",
      source: null,
    }));

    writers.laneRun.adopt(
      new LaneEnvironmentalDeferGate(),
      {
        laneGaveUpAt: new Date(ORIGIN_MS).toISOString(),
        laneGaveUpSource: "a_producer_this_build_never_heard_of",
      },
      Date.now()
    );

    const gaveUp = categoriesOf(GAVE_UP);
    expect(gaveUp).toHaveLength(1);
    expect(gaveUp[0]?.diagnostics?.syncLaneGaveUp).toEqual({
      lane: SyncLane.SessionMetadata,
    });
    expect(gaveUp[0]?.message).toContain("is UNCLASSIFIED for it");
    expect(gaveUp[0]?.message).not.toContain("KEEPS ATTEMPTING");
    expect(gaveUp[0]?.message).not.toContain("has stopped attempting");
    expect(gaveUp[0]?.message).toContain(
      "the durable row it was resumed from could not supply one"
    );
  });

  it("adopts a SECOND identity's stamp instead of folding it into the first", () => {
    let sourceKey = "agent_sessions:target-a";
    const writers = createOutboxWriters(() => ({ sourceKey, source: null }));
    const gate = new LaneEnvironmentalDeferGate();
    writers.laneRun.adopt(
      gate,
      { laneGaveUpAt: new Date(ORIGIN_MS).toISOString() },
      Date.now()
    );
    expect(categoriesOf(GAVE_UP)).toHaveLength(1);

    sourceKey = "agent_sessions:target-b";
    writers.laneRun.adopt(
      gate,
      { laneGaveUpAt: new Date(ORIGIN_MS + 1000).toISOString() },
      Date.now()
    );

    expect(categoriesOf(GAVE_UP)).toHaveLength(2);
    expect(categoriesOf(REARMED)).toHaveLength(0);
  });
});
