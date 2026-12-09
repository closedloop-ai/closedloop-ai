import {
  LaneGiveUpSource,
  SyncLane,
  SyncReason,
} from "@closedloop-ai/telemetry-contract/sync";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ComponentLaneGiveUp } from "../src/main/agent-sync/agent-component-lane-give-up.js";
import type { AgentComponentSyncLaneOptions } from "../src/main/agent-sync/agent-component-sync-lane-contract.js";
import { AgentComponentSyncLane } from "../src/main/agent-sync/agent-session-sync-component-lane.js";
import type { AgentSessionSyncSource } from "../src/main/agent-sync/agent-session-sync-source.js";
import type { PersistedLaneRun } from "../src/main/agent-sync/sync-cursor-state-source.js";
import { createTransitionLogger } from "../src/main/diagnostics/component-sync-diagnostics.js";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import { LaneEnvironmentalDeferGate } from "../src/main/sync/lane-environmental-defer.js";
import type { PersistedLaneRunRead } from "../src/main/sync/lane-run-policy.js";
import { reportSyncLaneGaveUp } from "../src/main/telemetry/sync-lane-give-up-telemetry.js";
import {
  laneFailureResult,
  syncedFor,
} from "./agent-session-sync-component-test-utils.js";

vi.mock("../src/main/telemetry/sync-lane-give-up-telemetry.js", () => ({
  reportSyncLaneGaveUp: vi.fn(),
  reportSyncLaneReArmed: vi.fn(),
  clearSyncLaneGiveUpAnnouncement: vi.fn(),
}));

const KEY = "agent_components:target-a";
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
const FIRST_MS = Date.parse("2026-08-03T12:00:00.000Z");
const SECOND_MS = Date.parse("2026-08-05T12:00:00.000Z");

async function settle(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
}

function laneRunRow(run: PersistedLaneRun): PersistedLaneRunRead {
  return {
    ...(run.laneStalledSince === null
      ? {}
      : { laneStalledSince: run.laneStalledSince }),
    ...(run.laneGaveUpAt === null ? {} : { laneGaveUpAt: run.laneGaveUpAt }),
    ...(run.laneGaveUpReason === null
      ? {}
      : { laneGaveUpReason: run.laneGaveUpReason }),
    ...(run.laneGaveUpSource === null
      ? {}
      : { laneGaveUpSource: run.laneGaveUpSource }),
  };
}

function makeDurableRun() {
  let row: PersistedLaneRunRead = {};
  const runWrites: PersistedLaneRun[] = [];
  const source = {
    recordLaneRun: (_key: string, run: PersistedLaneRun) => {
      runWrites.push(run);
      row = laneRunRow(run);
    },
  } as unknown as AgentSessionSyncSource;
  return {
    source,
    runWrites,
    row: () => row,
    seed: (seeded: PersistedLaneRunRead) => {
      row = seeded;
    },
  };
}

function makeLane(source: AgentSessionSyncSource) {
  const gate = new LaneEnvironmentalDeferGate();
  const giveUp = new ComponentLaneGiveUp({
    gate,
    getSource: () => source,
    diag: createTransitionLogger("test-give-up"),
  });
  return { gate, giveUp };
}

function makeProductionLane(seeded: PersistedLaneRunRead) {
  const runWrites: PersistedLaneRun[] = [];
  const lastSeenAt = new Date(FIRST_MS - 30 * MINUTE_MS).toISOString();
  const source = {
    loadSyncState: () =>
      Promise.resolve({
        observedTopUpdatedAt: null,
        observedIdsAtTopUpdatedAt: [],
        deadLetteredIds: [],
        ...seeded,
      }),
    recordLaneRun: (_key: string, run: PersistedLaneRun) => {
      runWrites.push(run);
    },
  } as unknown as AgentSessionSyncSource;
  const options: AgentComponentSyncLaneOptions = {
    getSource: () => source,
    getSyncComputeTargetId: () => "target-a",
    listComponentCursorRows: (sinceTs: string) =>
      Promise.resolve(
        sinceTs === "" ? [{ id: "c-a", last_seen_at: lastSeenAt }] : []
      ),
    loadComponentRows: (ids: string[]) =>
      Promise.resolve(ids.map((id) => syncedFor(id, lastSeenAt))),
    sendComponents: () => Promise.resolve(laneFailureResult()),
  };
  const lane = new AgentComponentSyncLane(options, {
    getSourceStateGeneration: () => 1,
    isStarted: () => true,
  });
  return { runWrites, syncOnce: () => lane.syncOnce() };
}

async function runProcess(
  durable: ReturnType<typeof makeDurableRun>,
  startedAtMs: number,
  failureAtMs: number[],
  options: { adoptOrigin?: boolean } = {}
) {
  const lane = makeLane(durable.source);
  const row = durable.row();
  lane.giveUp.adoptPersisted(
    KEY,
    options.adoptOrigin === false
      ? { ...row, laneStalledSince: undefined }
      : row,
    startedAtMs
  );
  for (const at of failureAtMs) {
    lane.giveUp.noteEnvironmentalOutcome(
      lane.gate.noteEnvironmentalFailure(at),
      SyncReason.IngestionFailed
    );
    lane.giveUp.reconcile(KEY);
  }
  await settle();
  return lane;
}

async function fourRelaunchesAcrossA28HourOutage(options: {
  adoptOrigin?: boolean;
}) {
  const durable = makeDurableRun();
  let lane = await runProcess(durable, FIRST_MS, [FIRST_MS], options);
  for (let relaunch = 1; relaunch <= 3; relaunch += 1) {
    const startedAt = FIRST_MS + relaunch * 7 * HOUR_MS;
    lane = await runProcess(
      durable,
      startedAt,
      [startedAt, startedAt + 7 * HOUR_MS],
      options
    );
  }
  return { durable, lane };
}

describe("ISS-10053: the ceiling survives a desktop that keeps restarting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("gives up in the FOURTH process of a 28h outage no process saw 24h of", async () => {
    const { lane } = await fourRelaunchesAcrossA28HourOutage({});

    expect(lane.gate.isGivenUp(FIRST_MS + 28 * HOUR_MS)).toBe(true);
  });

  it("...and does NOT give up when the run origin is not resumed", async () => {
    const { lane } = await fourRelaunchesAcrossA28HourOutage({
      adoptOrigin: false,
    });

    expect(lane.gate.isGivenUp(FIRST_MS + 28 * HOUR_MS)).toBe(false);
  });

  it("carries the run origin onto the row, so the next launch can resume it", async () => {
    const { durable } = await fourRelaunchesAcrossA28HourOutage({});

    expect(durable.row().laneStalledSince).toBe(
      new Date(FIRST_MS).toISOString()
    );
    expect(durable.row().laneGaveUpSource).toBe(
      LaneGiveUpSource.EnvironmentalGate
    );
    expect(durable.row().laneGaveUpReason).toBe(SyncReason.IngestionFailed);
  });

  it("clears all four columns in ONE write when the lane answers", async () => {
    const { durable, lane } = await fourRelaunchesAcrossA28HourOutage({});
    const writesBeforeAnswer = durable.runWrites.length;

    lane.gate.noteLaneAnswered();
    lane.giveUp.reconcile(KEY);
    await settle();

    expect(durable.runWrites).toHaveLength(writesBeforeAnswer + 1);
    expect(durable.runWrites.at(-1)).toEqual({
      laneStalledSince: null,
      laneGaveUpAt: null,
      laneGaveUpReason: null,
      laneGaveUpSource: null,
    });
    expect(durable.row()).toEqual({});
  });
});

describe("ISS-9963: a resumed give-up reports its real cause and duration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("announces the reason and the duration it read off the row", async () => {
    const durable = makeDurableRun();
    durable.seed({
      laneStalledSince: new Date(FIRST_MS - 28 * HOUR_MS).toISOString(),
      laneGaveUpAt: new Date(FIRST_MS - MINUTE_MS).toISOString(),
      laneGaveUpReason: SyncReason.IngestionFailed,
      laneGaveUpSource: LaneGiveUpSource.EnvironmentalGate,
    });
    const lane = makeLane(durable.source);

    lane.giveUp.adoptPersisted(KEY, durable.row(), FIRST_MS);
    expect(lane.giveUp.holdTick(FIRST_MS)).toBe(true);
    await settle();

    expect(reportSyncLaneGaveUp).toHaveBeenCalledWith(
      expect.objectContaining({
        lane: SyncLane.ComponentInventory,
        reason: SyncReason.IngestionFailed,
        stalledForMs: 28 * HOUR_MS,
      })
    );
  });

  it("reports the duration as UNMEASURED when the row carries no origin", async () => {
    const durable = makeDurableRun();
    durable.seed({
      laneGaveUpAt: new Date(FIRST_MS - MINUTE_MS).toISOString(),
    });
    const lane = makeLane(durable.source);

    lane.giveUp.adoptPersisted(KEY, durable.row(), FIRST_MS);
    expect(lane.giveUp.holdTick(FIRST_MS)).toBe(true);
    await settle();

    expect(reportSyncLaneGaveUp).toHaveBeenCalledWith(
      expect.objectContaining({ reason: null, stalledForMs: null })
    );
  });
});

describe("ISS-10043: only a LANE-wide give-up becomes a lane hold", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("refuses to resume a ROW-CEILING give-up, and holds no tick for it", async () => {
    const durable = makeDurableRun();
    durable.seed({
      laneStalledSince: new Date(FIRST_MS - 28 * HOUR_MS).toISOString(),
      laneGaveUpAt: new Date(FIRST_MS - MINUTE_MS).toISOString(),
      laneGaveUpReason: SyncReason.IngestionFailed,
      laneGaveUpSource: LaneGiveUpSource.RowCeiling,
    });
    const lane = makeLane(durable.source);

    lane.giveUp.adoptPersisted(KEY, durable.row(), FIRST_MS);
    await settle();

    expect(lane.gate.giveUpStampMs()).toBe(null);
    expect(lane.giveUp.holdTick(FIRST_MS)).toBe(false);
    expect(reportSyncLaneGaveUp).not.toHaveBeenCalled();
  });

  it("...while the SAME row attributed to the GATE is resumed and held", async () => {
    const durable = makeDurableRun();
    durable.seed({
      laneStalledSince: new Date(FIRST_MS - 28 * HOUR_MS).toISOString(),
      laneGaveUpAt: new Date(FIRST_MS - MINUTE_MS).toISOString(),
      laneGaveUpReason: SyncReason.IngestionFailed,
      laneGaveUpSource: LaneGiveUpSource.EnvironmentalGate,
    });
    const lane = makeLane(durable.source);

    lane.giveUp.adoptPersisted(KEY, durable.row(), FIRST_MS);
    await settle();

    expect(lane.gate.giveUpStampMs()).toBe(FIRST_MS - MINUTE_MS);
    expect(lane.giveUp.holdTick(FIRST_MS)).toBe(true);
  });
});

describe("PLN-2028 D4: a re-hydration cannot blank a give-up this process holds", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps the cause when the row lost the give-up to a write that never landed", async () => {
    const durable = makeDurableRun();
    const lane = makeLane(durable.source);
    const gaveUpAtMs = FIRST_MS + 25 * HOUR_MS;

    lane.giveUp.adoptPersisted(KEY, durable.row(), FIRST_MS);
    for (const at of [FIRST_MS, gaveUpAtMs]) {
      lane.giveUp.noteEnvironmentalOutcome(
        lane.gate.noteEnvironmentalFailure(at),
        SyncReason.IngestionFailed
      );
    }
    expect(durable.row()).toEqual({});

    lane.giveUp.adoptPersisted(KEY, durable.row(), gaveUpAtMs);
    lane.giveUp.reconcile(KEY);
    await settle();

    expect(durable.row().laneGaveUpAt).toBe(new Date(gaveUpAtMs).toISOString());
    expect(durable.row().laneGaveUpReason).toBe(SyncReason.IngestionFailed);
  });
});

describe("ISS-10053: the run is resumed by the PRODUCTION lane, not only by the helper", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(FIRST_MS));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("gives up on the FIRST lane failure after resuming an origin already past the ceiling", async () => {
    const lane = makeProductionLane({
      laneStalledSince: new Date(FIRST_MS - 25 * HOUR_MS).toISOString(),
    });

    await lane.syncOnce();
    await settle();

    expect(lane.runWrites.at(-1)).toEqual({
      laneStalledSince: new Date(FIRST_MS - 25 * HOUR_MS).toISOString(),
      laneGaveUpAt: new Date(FIRST_MS).toISOString(),
      laneGaveUpReason: SyncReason.TransportError,
      laneGaveUpSource: LaneGiveUpSource.EnvironmentalGate,
    });
  });

  it("...and does NOT when the row carries no origin to resume", async () => {
    const lane = makeProductionLane({});

    await lane.syncOnce();
    await settle();

    expect(lane.runWrites.at(-1)?.laneGaveUpAt).toBe(null);
  });
});

describe("ComponentLaneGiveUp persist diagnostic", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("logs a SECOND persist failure that a later success separated from the first", async () => {
    const warn = vi
      .spyOn(gatewayLog, "warn")
      .mockImplementation(() => undefined);
    let refuseWrite = true;
    const source = {
      recordLaneRun: () =>
        refuseWrite
          ? Promise.reject(new Error("db-host exited (code: 0)"))
          : Promise.resolve(),
    } as unknown as AgentSessionSyncSource;
    const { gate, giveUp } = makeLane(source);

    gate.hydrateGiveUp(FIRST_MS, FIRST_MS);
    giveUp.reconcile(KEY);
    await settle();
    expect(warn).toHaveBeenCalledTimes(1);

    refuseWrite = false;
    gate.noteLaneAnswered();
    giveUp.reconcile(KEY);
    await settle();
    expect(warn).toHaveBeenCalledTimes(1);

    refuseWrite = true;
    gate.hydrateGiveUp(SECOND_MS, SECOND_MS);
    giveUp.reconcile(KEY);
    await settle();
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("still says a STUCK failure only once, however many ticks it spans", async () => {
    const warn = vi
      .spyOn(gatewayLog, "warn")
      .mockImplementation(() => undefined);
    const source = {
      recordLaneRun: () => Promise.reject(new Error("db-host exited")),
    } as unknown as AgentSessionSyncSource;
    const { gate, giveUp } = makeLane(source);

    gate.hydrateGiveUp(FIRST_MS, FIRST_MS);
    for (const at of [FIRST_MS, SECOND_MS, SECOND_MS + 1]) {
      gate.hydrateGiveUp(at, at);
      giveUp.reconcile(KEY);
      await settle();
    }

    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("REPAIRS a row whose stamp is ahead of the clock, and names it", async () => {
    const warn = vi
      .spyOn(gatewayLog, "warn")
      .mockImplementation(() => undefined);
    const durable = makeDurableRun();
    const { gate, giveUp } = makeLane(durable.source);

    const skewedAt = new Date(FIRST_MS + 90 * 86_400_000).toISOString();
    giveUp.adoptPersisted(KEY, { laneGaveUpAt: skewedAt }, FIRST_MS);
    await settle();

    expect(gate.giveUpStampMs()).toBe(FIRST_MS);
    expect(durable.runWrites.at(-1)?.laneGaveUpAt).toBe(
      new Date(FIRST_MS).toISOString()
    );
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("writes NOTHING back for a run that is already a real instant", async () => {
    const durable = makeDurableRun();
    const { gate, giveUp } = makeLane(durable.source);

    giveUp.adoptPersisted(
      KEY,
      { laneGaveUpAt: new Date(FIRST_MS).toISOString() },
      SECOND_MS
    );
    await settle();

    expect(gate.giveUpStampMs()).toBe(FIRST_MS);
    expect(durable.runWrites).toEqual([]);
  });
});
