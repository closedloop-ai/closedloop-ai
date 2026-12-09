import { afterEach, describe, expect, it } from "vitest";
import type { StaleSessionSweepResult } from "../src/main/database/session-maintenance.js";
import {
  type StaleSessionSweepSchedule,
  startStaleSessionSweepSchedule,
} from "../src/main/database/stale-session-sweep-schedule.js";

const HELD_BACK_PREFIX = "stale-session sweep: held back ";

let schedule: StaleSessionSweepSchedule | undefined;

afterEach(() => {
  schedule?.stop();
  schedule = undefined;
});

function heldBackResult(heldBack: number): StaleSessionSweepResult {
  return { swept: 0, sweptIds: [], heldBack };
}

describe("startStaleSessionSweepSchedule (ISS-13294)", () => {
  it("logs held-back rows only when the held-back count changes", async () => {
    const results = [1, 1, 1, 2, 2, 0, 1].map(heldBackResult);
    const lines: string[] = [];
    schedule = startStaleSessionSweepSchedule({
      sweep: () => Promise.resolve(results.shift() ?? heldBackResult(0)),
      onSwept: () => undefined,
      log: (message) => lines.push(message),
      intervalMs: 60 * 60_000,
    });

    for (let tick = 0; tick < 7; tick++) {
      await schedule.sweepOnce();
    }

    expect(
      lines
        .filter((line) => line.startsWith(HELD_BACK_PREFIX))
        .map((line) => line.slice(HELD_BACK_PREFIX.length).split(" ")[0])
    ).toEqual(["1", "2", "1"]);
  });
});
