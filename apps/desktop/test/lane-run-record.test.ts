import {
  LaneGiveUpSource,
  SyncReason,
} from "@closedloop-ai/telemetry-contract/sync";
import { describe, expect, it } from "vitest";
import type { PersistedLaneRun } from "../src/main/agent-sync/sync-cursor-state-source.js";
import {
  LaneRunRecord,
  type LaneRunState,
  laneGiveUpStampOnly,
  sourceLaneGiveUpStampPersist,
  sourceLaneRunPersist,
} from "../src/main/sync/lane-run-record.js";

const KEY = "agent_components:target-a";
const OTHER_KEY = "agent_components:target-b";
const OPENED_MS = Date.parse("2026-08-02T12:00:00.000Z");
const GAVE_UP_MS = Date.parse("2026-08-03T12:00:00.000Z");
const LATER_MS = GAVE_UP_MS + 3_600_000;
const OPENED_AT = new Date(OPENED_MS).toISOString();
const GAVE_UP_AT = new Date(GAVE_UP_MS).toISOString();
const LATER_AT = new Date(LATER_MS).toISOString();

async function settle(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
}

function gateRun(overrides: Partial<LaneRunState> = {}): LaneRunState {
  return {
    stalledSinceMs: OPENED_MS,
    gaveUpAtMs: GAVE_UP_MS,
    reason: SyncReason.IngestionFailed,
    source: LaneGiveUpSource.EnvironmentalGate,
    ...overrides,
  };
}

const GATE_RECORD: PersistedLaneRun = {
  laneStalledSince: OPENED_AT,
  laneGaveUpAt: GAVE_UP_AT,
  laneGaveUpReason: SyncReason.IngestionFailed,
  laneGaveUpSource: LaneGiveUpSource.EnvironmentalGate,
};

const CLEARED_RECORD: PersistedLaneRun = {
  laneStalledSince: null,
  laneGaveUpAt: null,
  laneGaveUpReason: null,
  laneGaveUpSource: null,
};

function makeRecord(
  options: {
    available?: boolean | (() => boolean);
    onWrite?: (key: string, run: PersistedLaneRun) => void | Promise<void>;
    throwFrom?: "succeeded" | "failed";
  } = {}
) {
  const writes: Array<{ key: string; run: PersistedLaneRun }> = [];
  const failures: string[] = [];
  const counts = { succeeded: 0, unavailable: 0 };
  const record = new LaneRunRecord({
    getPersist: () =>
      isAvailable(options.available)
        ? (key, run) => {
            writes.push({ key, run });
            return options.onWrite?.(key, run);
          }
        : undefined,
    onWriteFailed: (message) => {
      failures.push(message);
      if (options.throwFrom === "failed") {
        throw new Error("the failure hook is broken");
      }
    },
    onWriteSucceeded: () => {
      counts.succeeded += 1;
      if (options.throwFrom === "succeeded") {
        throw new Error("the success hook is broken");
      }
    },
    onPersistUnavailable: () => {
      counts.unavailable += 1;
    },
  });
  return { record, writes, failures, counts };
}

describe("LaneRunRecord change detection", () => {
  it("writes a changed record once and says nothing the second time", async () => {
    const { record, writes, counts } = makeRecord();

    record.reconcile(KEY, gateRun());
    record.reconcile(KEY, gateRun());
    await settle();

    expect(writes).toEqual([{ key: KEY, run: GATE_RECORD }]);
    expect(counts.succeeded).toBe(1);
  });

  it("writes again when ANY of the four columns genuinely changes", async () => {
    const { record, writes } = makeRecord();

    record.reconcile(KEY, gateRun());
    record.reconcile(KEY, gateRun({ stalledSinceMs: GAVE_UP_MS }));
    record.reconcile(KEY, gateRun({ gaveUpAtMs: LATER_MS }));
    record.reconcile(KEY, gateRun({ reason: SyncReason.RateLimited }));
    record.reconcile(KEY, gateRun({ source: LaneGiveUpSource.RowCeiling }));
    await settle();

    expect(writes).toHaveLength(5);
  });

  it("never carries one identity's believed record onto another's row", async () => {
    const { record, writes } = makeRecord();

    record.reconcile(KEY, gateRun());
    record.reconcile(OTHER_KEY, gateRun());
    await settle();

    expect(writes.map((write) => write.key)).toEqual([KEY, OTHER_KEY]);
  });

  it("adopts a hydrated record without writing it back, and still writes a different one", async () => {
    const { record, writes } = makeRecord();

    record.adopt(KEY, gateRun());
    record.reconcile(KEY, gateRun());
    await settle();
    expect(writes).toEqual([]);

    record.reconcile(KEY, laneGiveUpStampOnly(null));
    await settle();
    expect(writes).toEqual([{ key: KEY, run: CLEARED_RECORD }]);
  });

  it("forgets the identity on clearIdentity, so the next reconcile re-writes", async () => {
    const { record, writes } = makeRecord();

    record.adopt(KEY, laneGiveUpStampOnly(null));
    record.reconcile(KEY, laneGiveUpStampOnly(null));
    await settle();
    expect(writes).toEqual([]);

    record.clearIdentity();
    record.reconcile(KEY, laneGiveUpStampOnly(null));
    await settle();
    expect(writes).toEqual([{ key: KEY, run: CLEARED_RECORD }]);
  });

  it("writes a non-finite instant as a CLEARED column rather than throwing", async () => {
    const { record, writes, failures } = makeRecord();

    record.reconcile(KEY, gateRun({ stalledSinceMs: Number.NaN }));
    await settle();

    expect(writes[0]?.run.laneStalledSince).toBe(null);
    expect(failures).toEqual([]);
  });
});

describe("LaneRunRecord acknowledged writes (PLN-2028 D5)", () => {
  it("re-attempts a REJECTED write exactly once, with the identical record", async () => {
    const { record, writes, failures, counts } = makeRecord({
      onWrite: () => Promise.reject(new Error("db-host exited")),
    });

    record.reconcile(KEY, gateRun());
    await settle();

    expect(writes).toEqual([
      { key: KEY, run: GATE_RECORD },
      { key: KEY, run: GATE_RECORD },
    ]);
    expect(failures).toEqual(["db-host exited"]);
    expect(counts.succeeded).toBe(0);
  });

  it("stops at the re-attempt when it LANDS, and reports the success once", async () => {
    let rejectNext = true;
    const { record, writes, failures, counts } = makeRecord({
      onWrite: () => {
        if (rejectNext) {
          rejectNext = false;
          return Promise.reject(new Error("db-host exited"));
        }
        return Promise.resolve();
      },
    });

    record.reconcile(KEY, gateRun());
    await settle();

    expect(writes).toHaveLength(2);
    expect(failures).toEqual([]);
    expect(counts.succeeded).toBe(1);
  });

  it("DROPS a re-attempt a newer record has overtaken, so a clear is not undone", async () => {
    let rejectNext = true;
    const { record, writes } = makeRecord({
      onWrite: () => {
        if (rejectNext) {
          rejectNext = false;
          return Promise.reject(new Error("db-host exited"));
        }
        return Promise.resolve();
      },
    });

    record.reconcile(KEY, gateRun());
    record.reconcile(KEY, laneGiveUpStampOnly(null));
    await settle();

    expect(writes).toEqual([
      { key: KEY, run: GATE_RECORD },
      { key: KEY, run: CLEARED_RECORD },
    ]);
    expect(writes.at(-1)?.run).toEqual(CLEARED_RECORD);
  });

  it("forgets the believed record after the re-attempt fails, so the next reconcile re-issues", async () => {
    const { record, writes } = makeRecord({
      onWrite: () => Promise.reject(new Error("db-host exited")),
    });

    record.reconcile(KEY, gateRun());
    await settle();
    expect(writes).toHaveLength(2);

    record.reconcile(KEY, gateRun());
    await settle();
    expect(writes).toHaveLength(4);
  });

  it("treats a synchronously THROWN write the same way, without taking down the tick", async () => {
    const { record, writes, failures } = makeRecord({
      onWrite: () => {
        throw new Error(
          "refused a lane-run write outside its column domain: laneGaveUpReason"
        );
      },
    });

    expect(() => record.reconcile(KEY, gateRun())).not.toThrow();
    await settle();

    expect(writes).toHaveLength(2);
    expect(failures).toEqual([
      "refused a lane-run write outside its column domain: laneGaveUpReason",
    ]);
  });

  it("names a lane with no durable write available and records no belief", () => {
    const { record, counts } = makeRecord({ available: false });

    record.reconcile(KEY, gateRun());
    record.reconcile(KEY, gateRun());

    expect(counts.unavailable).toBe(2);
  });

  it("names a delegate that VANISHED after the check, not a failed write", async () => {
    let available = true;
    const { record, writes, failures, counts } = makeRecord({
      available: () => available,
    });

    record.reconcile(KEY, gateRun());
    await settle();
    expect(writes).toHaveLength(1);

    record.reconcile(KEY, gateRun({ gaveUpAtMs: LATER_MS }));
    available = false;
    await settle();

    expect(writes).toHaveLength(1);
    expect(failures).toEqual([]);
    expect(counts.unavailable).toBe(1);

    available = true;
    record.reconcile(KEY, gateRun({ gaveUpAtMs: LATER_MS }));
    await settle();

    expect(writes.at(-1)?.run.laneGaveUpAt).toBe(LATER_AT);
  });
});

describe("LaneRunRecord: a broken outcome hook cannot end the write chain", () => {
  it("keeps writing after the SUCCESS hook throws, and does not re-issue the write that landed", async () => {
    const { record, writes, failures } = makeRecord({ throwFrom: "succeeded" });

    record.reconcile(KEY, gateRun());
    await settle();
    record.reconcile(KEY, gateRun({ gaveUpAtMs: LATER_MS }));
    await settle();

    expect(writes.map((write) => write.run.laneGaveUpAt)).toEqual([
      GAVE_UP_AT,
      LATER_AT,
    ]);
    expect(failures).toEqual([]);
  });

  it("keeps writing after the FAILURE hook throws on a rejected write", async () => {
    let refuseWrite = true;
    const { record, writes } = makeRecord({
      throwFrom: "failed",
      onWrite: () =>
        refuseWrite
          ? Promise.reject(new Error("db-host exited (code: 0)"))
          : undefined,
    });

    record.reconcile(KEY, gateRun());
    await settle();
    expect(writes).toHaveLength(2);

    refuseWrite = false;
    record.reconcile(KEY, gateRun({ gaveUpAtMs: LATER_MS }));
    await settle();

    expect(writes.at(-1)?.run.laneGaveUpAt).toBe(LATER_AT);
  });
});

describe("LaneRunRecord.anchorGiveUp", () => {
  it("holds the give-up already on record instead of re-anchoring to the new instant", async () => {
    const { record, writes } = makeRecord();

    record.anchorGiveUp(KEY, GAVE_UP_MS);
    record.anchorGiveUp(KEY, LATER_MS);
    record.anchorGiveUp(KEY, LATER_MS + 5000);
    await settle();

    expect(writes).toEqual([
      { key: KEY, run: { ...CLEARED_RECORD, laneGaveUpAt: GAVE_UP_AT } },
    ]);
  });

  it("anchors to a give-up HYDRATED from disk, so a relaunch does not restart it", async () => {
    const { record, writes } = makeRecord();

    record.adopt(KEY, laneGiveUpStampOnly(GAVE_UP_MS));
    record.anchorGiveUp(KEY, LATER_MS);
    await settle();

    expect(writes).toEqual([]);
  });

  it("carries the rest of the believed record through, so a stamp cannot erase an origin", async () => {
    const { record, writes } = makeRecord();

    record.adopt(KEY, gateRun({ gaveUpAtMs: null }));
    record.anchorGiveUp(KEY, LATER_MS);
    await settle();

    expect(writes).toEqual([
      { key: KEY, run: { ...GATE_RECORD, laneGaveUpAt: LATER_AT } },
    ]);
  });

  it("writes the new instant when nothing is on record to hold", async () => {
    const fresh = makeRecord();
    fresh.record.anchorGiveUp(KEY, LATER_MS);
    await settle();
    expect(fresh.writes).toEqual([
      { key: KEY, run: { ...CLEARED_RECORD, laneGaveUpAt: LATER_AT } },
    ]);

    const answered = makeRecord();
    answered.record.adopt(KEY, laneGiveUpStampOnly(GAVE_UP_MS));
    answered.record.reconcile(KEY, laneGiveUpStampOnly(null));
    answered.record.anchorGiveUp(KEY, LATER_MS);
    await settle();
    expect(answered.writes.at(-1)?.run.laneGaveUpAt).toBe(LATER_AT);

    const switched = makeRecord();
    switched.record.adopt(KEY, laneGiveUpStampOnly(GAVE_UP_MS));
    switched.record.anchorGiveUp(OTHER_KEY, LATER_MS);
    await settle();
    expect(switched.writes).toEqual([
      { key: OTHER_KEY, run: { ...CLEARED_RECORD, laneGaveUpAt: LATER_AT } },
    ]);
  });
});

describe("lane-run persist derivations", () => {
  it("answers nothing when the source cannot record the op it needs", () => {
    expect(sourceLaneRunPersist(() => null)).toBeUndefined();
    expect(sourceLaneRunPersist(() => ({}))).toBeUndefined();
    expect(sourceLaneGiveUpStampPersist(() => null)).toBeUndefined();
    expect(sourceLaneGiveUpStampPersist(() => ({}))).toBeUndefined();
  });

  it("calls THROUGH the source rather than capturing its method (ISS-4620)", () => {
    const calls: string[] = [];
    const source = {
      recordLaneRun: () => {
        calls.push("first");
      },
    };
    const persist = sourceLaneRunPersist(() => source);

    source.recordLaneRun = () => {
      calls.push("second");
    };
    persist?.(KEY, GATE_RECORD);

    expect(calls).toEqual(["second"]);
  });

  it("sends the stamp ALONE through the compatibility alias", () => {
    const stampWrites: Array<string | null> = [];
    const persist = sourceLaneGiveUpStampPersist(() => ({
      recordLaneGiveUp: (_key: string, gaveUpAt: string | null) => {
        stampWrites.push(gaveUpAt);
      },
    }));

    persist?.(KEY, GATE_RECORD);

    expect(stampWrites).toEqual([GAVE_UP_AT]);
  });
});

function isAvailable(
  available: boolean | (() => boolean) | undefined
): boolean {
  if (typeof available === "function") {
    return available();
  }
  return available !== false;
}
