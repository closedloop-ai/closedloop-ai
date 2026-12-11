import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  DATA_REVISION_REBUILD_IDLE_PAUSE_MS,
  DATA_REVISION_REBUILD_WRITE_PAUSE_MS,
  runDataRevisionRebuild,
} from "../src/main/collectors/engine/data-revision-rebuild.js";
import {
  fakeCollector,
  makePopulatedSession as makeSession,
} from "./normalized-session-test-utils.js";

describe("ISS-4711 adaptive write pause (memory-pressure / renderer-read gate)", () => {
  const runAdaptiveRebuild = async (gate: {
    isDbHostUnderMemoryPressure?: () => boolean;
    hasRecentRendererRead?: () => boolean;
  }): Promise<{ rebuilt: number; delayCalls: number[] }> => {
    const source = "/fake/iss-4711-adaptive.jsonl";
    const delayCalls: number[] = [];
    const collector = fakeCollector("claude", {
      sources: [source],
      sessionIdForSource: () => "iss-4711-adaptive",
    });
    const result = await runDataRevisionRebuild({
      collectors: [collector],
      db: {
        listStaleRevisionSessions: async () => [
          { id: "iss-4711-adaptive", harness: "claude", status: "inactive" },
        ],
        rebuildSessionFromParse: () =>
          Promise.resolve({ rebuilt: true, activeRace: false }),
        deleteSessionRow: () => Promise.resolve(true),
      },
      cooperativeDelay: (ms) => {
        delayCalls.push(ms);
        return Promise.resolve();
      },
      ...gate,
      parseSource: () =>
        Promise.resolve([makeSession({ sessionId: "iss-4711-adaptive" })]),
    });
    return { rebuilt: result.rebuilt, delayCalls };
  };

  test("takes the full cooperative pause under simulated memory pressure", async () => {
    const { rebuilt, delayCalls } = await runAdaptiveRebuild({
      isDbHostUnderMemoryPressure: () => true,
      hasRecentRendererRead: () => false,
    });
    assert.equal(rebuilt, 1);
    assert.deepEqual(delayCalls, [DATA_REVISION_REBUILD_WRITE_PAUSE_MS]);
  });

  test("takes the full cooperative pause on a recent renderer read", async () => {
    const { rebuilt, delayCalls } = await runAdaptiveRebuild({
      isDbHostUnderMemoryPressure: () => false,
      hasRecentRendererRead: () => true,
    });
    assert.equal(rebuilt, 1);
    assert.deepEqual(delayCalls, [DATA_REVISION_REBUILD_WRITE_PAUSE_MS]);
  });

  test("skips the flat 50ms floor when idle: no pressure and no recent renderer read", async () => {
    const { rebuilt, delayCalls } = await runAdaptiveRebuild({
      isDbHostUnderMemoryPressure: () => false,
      hasRecentRendererRead: () => false,
    });
    assert.equal(rebuilt, 1);
    assert.deepEqual(delayCalls, [DATA_REVISION_REBUILD_IDLE_PAUSE_MS]);
    assert.notEqual(delayCalls[0], DATA_REVISION_REBUILD_WRITE_PAUSE_MS);
  });

  test("defaults to the idle fast path when neither signal is wired", async () => {
    const { rebuilt, delayCalls } = await runAdaptiveRebuild({});
    assert.equal(rebuilt, 1);
    assert.deepEqual(delayCalls, [DATA_REVISION_REBUILD_IDLE_PAUSE_MS]);
  });
});
