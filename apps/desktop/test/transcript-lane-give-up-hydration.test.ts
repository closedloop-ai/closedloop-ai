import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { TranscriptLaneRecoveryStore } from "../src/main/database/transcript-lane-recovery-delegates.js";
import { TranscriptSyncClientError } from "../src/main/transcript/desktop-transcripts-client.js";
import {
  buildTranscriptSyncSourceKey,
  TranscriptLaneGiveUp,
} from "../src/main/transcript-sync/transcript-lane-give-up.js";

const NOW = "2026-07-09T00:00:00.000Z";
const NOW_MS = Date.parse(NOW);
const TARGET = "ct-1";
const KEY = buildTranscriptSyncSourceKey(TARGET);
const READ_FAILED_PATTERN = /^transcript lane give-up read failed: boom;/;
const REVIVAL_FAILED_PATTERN = /^transcript lane revival failed: nope;/;

type FakeStore = TranscriptLaneRecoveryStore & {
  loads: string[];
  records: [string, string | null][];
  revives: [string, string][];
};

function makeStore(overrides: {
  load?: (key: string) => Promise<string | null>;
  revive?: () => Promise<number>;
}): FakeStore {
  const loads: string[] = [];
  const records: [string, string | null][] = [];
  const revives: [string, string][] = [];
  return {
    loads,
    records,
    revives,
    loadLaneGiveUp: (key) => {
      loads.push(key);
      return overrides.load ? overrides.load(key) : Promise.resolve(null);
    },
    recordLaneGiveUp: (key, gaveUpAt) => {
      records.push([key, gaveUpAt]);
      return Promise.resolve();
    },
    reviveEnvironmentUnavailableDeadLetters: (now, computeTargetId) => {
      revives.push([now, computeTargetId]);
      return overrides.revive ? overrides.revive() : Promise.resolve(0);
    },
  };
}

function makeGiveUp(store: FakeStore) {
  const logs: string[] = [];
  const giveUp = new TranscriptLaneGiveUp({
    getStore: () => store,
    log: (message) => logs.push(message),
  });
  return { giveUp, logs };
}

async function flushWrites(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
  }
}

describe("holdDrain hydration", () => {
  it("holds nothing and reads nothing without a compute target", async () => {
    const store = makeStore({});
    const { giveUp } = makeGiveUp(store);
    assert.equal(await giveUp.holdDrain(store, null, NOW), false);
    assert.deepEqual(store.loads, []);
    assert.deepEqual(store.revives, []);
  });

  it("proceeds on a failed read, logs the failure once, and re-reads next pass", async () => {
    let fail = true;
    const store = makeStore({
      load: () =>
        fail ? Promise.reject(new Error("boom")) : Promise.resolve(null),
    });
    const { giveUp, logs } = makeGiveUp(store);

    assert.equal(await giveUp.holdDrain(store, TARGET, NOW), false);
    assert.equal(await giveUp.holdDrain(store, TARGET, NOW), false);
    assert.deepEqual(store.loads, [KEY, KEY]);
    assert.equal(logs.filter((l) => READ_FAILED_PATTERN.test(l)).length, 1);
    assert.deepEqual(store.revives, [], "an unread stamp revives nothing");

    fail = false;
    assert.equal(await giveUp.holdDrain(store, TARGET, NOW), false);
    assert.deepEqual(store.revives, [[NOW, TARGET]]);

    fail = true;
    await giveUp.holdDrain(store, "ct-2", NOW);
    assert.equal(
      logs.filter((l) => READ_FAILED_PATTERN.test(l)).length,
      2,
      "a successful read resets the latch"
    );
  });

  it("overlapping passes for the same identity share one read", async () => {
    let release: (value: string | null) => void = () => undefined;
    const store = makeStore({
      load: () =>
        new Promise<string | null>((resolve) => {
          release = resolve;
        }),
    });
    const { giveUp } = makeGiveUp(store);
    const first = giveUp.holdDrain(store, TARGET, NOW);
    const second = giveUp.holdDrain(store, TARGET, NOW);
    await Promise.resolve();
    release(null);
    assert.deepEqual(await Promise.all([first, second]), [false, false]);
    assert.deepEqual(store.loads, [KEY]);
  });

  it("an unreadable stamp is logged, treated as no give-up, and owes a revival", async () => {
    const store = makeStore({ load: () => Promise.resolve("not-a-date") });
    const { giveUp, logs } = makeGiveUp(store);
    assert.equal(await giveUp.holdDrain(store, TARGET, NOW), false);
    assert.ok(
      logs.includes(
        "transcript lane give-up stamp was unreadable (not-a-date); the lane resumes attempting and re-stamps if the outage is still on"
      )
    );
    assert.deepEqual(store.revives, [[NOW, TARGET]]);
  });

  it("a future stamp is normalized to now, rewritten, and holds the drain", async () => {
    const future = "2026-07-10T00:00:00.000Z";
    const store = makeStore({ load: () => Promise.resolve(future) });
    const { giveUp, logs } = makeGiveUp(store);
    assert.equal(await giveUp.holdDrain(store, TARGET, NOW), true);
    await flushWrites();
    assert.deepEqual(store.records, [[KEY, NOW]]);
    assert.ok(
      logs.includes(
        `transcript lane give-up stamp was ahead of the clock (${future}); normalized to now and rewritten so the re-arm window measures from a real instant`
      )
    );
    assert.ok(
      logs.includes(
        `transcript lane resumed a give-up recorded at ${NOW}; the drain holds until a recovery door opens`
      )
    );
    assert.deepEqual(store.revives, []);
  });
});

describe("revival", () => {
  it("retries a failed revival every pass, logs once, and reports the revived count", async () => {
    let outcome: () => Promise<number> = () =>
      Promise.reject(new Error("nope"));
    const store = makeStore({ revive: () => outcome() });
    const { giveUp, logs } = makeGiveUp(store);

    await giveUp.holdDrain(store, TARGET, NOW);
    await giveUp.holdDrain(store, TARGET, NOW);
    assert.equal(store.revives.length, 2);
    assert.equal(logs.filter((l) => REVIVAL_FAILED_PATTERN.test(l)).length, 1);

    outcome = () => Promise.resolve(2);
    await giveUp.holdDrain(store, TARGET, NOW);
    assert.ok(
      logs.includes(
        "transcript lane revived 2 row(s) paused on environment_unavailable"
      )
    );
    await giveUp.holdDrain(store, TARGET, NOW);
    assert.equal(
      store.revives.length,
      3,
      "a successful revival is not re-owed"
    );
  });

  it("a revival that finds nothing logs nothing", async () => {
    const store = makeStore({});
    const { giveUp, logs } = makeGiveUp(store);
    await giveUp.holdDrain(store, TARGET, NOW);
    assert.equal(store.revives.length, 1);
    assert.equal(
      logs.some((l) => l.startsWith("transcript lane revived")),
      false
    );
  });
});

describe("noteFailure on a held give-up", () => {
  const PAST = new Date(NOW_MS - 60_000).toISOString();

  async function heldGiveUp() {
    const store = makeStore({ load: () => Promise.resolve(PAST) });
    const made = makeGiveUp(store);
    if (!(await made.giveUp.holdDrain(store, TARGET, NOW))) {
      throw new Error("precondition: the past stamp must hold the drain");
    }
    return { store, ...made };
  }

  it("a local throw with no status leaves the give-up held", async () => {
    const { store, giveUp } = await heldGiveUp();
    giveUp.noteFailure({
      error: new TranscriptSyncClientError("local"),
      laneWide: false,
      stalledSince: NOW,
      now: NOW,
      computeTargetId: TARGET,
    });
    giveUp.noteFailure({
      error: new Error("plain"),
      laneWide: false,
      stalledSince: NOW,
      now: NOW,
      computeTargetId: TARGET,
    });
    await flushWrites();
    assert.deepEqual(store.records, []);
    assert.equal(await giveUp.holdDrain(store, TARGET, NOW), true);
  });

  it("an answered non-lane-wide status ends the give-up", async () => {
    const { store, giveUp, logs } = await heldGiveUp();
    giveUp.noteFailure({
      error: new TranscriptSyncClientError("conflict", 409),
      laneWide: false,
      stalledSince: NOW,
      now: NOW,
      computeTargetId: TARGET,
    });
    await flushWrites();
    assert.deepEqual(store.records, [[KEY, null]]);
    assert.ok(
      logs.includes(
        "transcript lane answered: give-up cleared; rows paused on environment_unavailable are revived before the next pass"
      )
    );
    assert.equal(await giveUp.holdDrain(store, TARGET, NOW), false);
    assert.deepEqual(store.revives, [[NOW, TARGET]]);
  });

  it("a failure for another target is ignored", async () => {
    const { store, giveUp } = await heldGiveUp();
    giveUp.noteFailure({
      error: new TranscriptSyncClientError("conflict", 409),
      laneWide: false,
      stalledSince: NOW,
      now: NOW,
      computeTargetId: "ct-other",
    });
    giveUp.noteLaneAnswered(null);
    await flushWrites();
    assert.deepEqual(store.records, []);
    assert.equal(await giveUp.holdDrain(store, TARGET, NOW), true);
  });
});
