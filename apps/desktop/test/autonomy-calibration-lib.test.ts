import assert from "node:assert/strict";
import { clampPercent, median } from "@repo/api/src/utils/math";
import { describe, test } from "vitest";
import {
  ANCESTOR_LONG_STRETCH_MS,
  ANCESTOR_PROMPT_BURST_MS,
  ancestorAutonomy,
  groupBursts,
  type SessionInput,
  scoreSession,
  sortedTimes,
  text,
} from "../scripts/autonomy-calibration-lib.js";
import {
  calledIdentifiers,
  declaredFunctionNames,
  namedImportsFrom,
  parseDesktopScript,
} from "./helpers/entrypoint-wiring.js";

const MINUTE_MS = 60_000;
const BASE_MS = Date.parse("2026-01-01T00:00:00.000Z");

function at(offsetMs: number): string {
  return new Date(BASE_MS + offsetMs).toISOString();
}

function session(overrides: Partial<SessionInput>): SessionInput {
  return {
    id: "session-1",
    harness: "claude",
    headless: false,
    promptTimestamps: [],
    agentActivityTimestamps: [],
    activityTimestamps: [],
    ...overrides,
  };
}

describe("ISS-5303: sortedTimes", () => {
  test("parses to epoch milliseconds and sorts ascending", () => {
    assert.deepEqual(sortedTimes([at(10_000), at(5000), at(20_000)]), [
      BASE_MS + 5000,
      BASE_MS + 10_000,
      BASE_MS + 20_000,
    ]);
  });

  test("drops unparseable timestamps instead of emitting NaN", () => {
    assert.deepEqual(sortedTimes([at(1000), "not-a-timestamp", ""]), [
      BASE_MS + 1000,
    ]);
  });

  test("returns an empty array for no input", () => {
    assert.deepEqual(sortedTimes([]), []);
  });
});

describe("ISS-5303: groupBursts collapses a typing burst into one episode", () => {
  test("no times means no episodes", () => {
    assert.deepEqual(groupBursts([], ANCESTOR_PROMPT_BURST_MS), []);
  });

  test("a lone time is its own zero-width episode", () => {
    assert.deepEqual(groupBursts([5000], 1000), [{ start: 5000, end: 5000 }]);
  });

  test("a gap EXACTLY on the threshold merges — the comparison is <=", () => {
    assert.deepEqual(groupBursts([0, 1000], 1000), [{ start: 0, end: 1000 }]);
  });

  test("a gap one millisecond past the threshold splits", () => {
    assert.deepEqual(groupBursts([0, 1001], 1000), [
      { start: 0, end: 0 },
      { start: 1001, end: 1001 },
    ]);
  });

  test("the window slides off the episode END, not its start", () => {
    assert.deepEqual(groupBursts([0, 900, 1800], 1000), [
      { start: 0, end: 1800 },
    ]);
  });
});

describe("ISS-5303: the @repo/api math contract ancestorAutonomy relies on", () => {
  test("median of no values is null, not undefined and not zero", () => {
    assert.equal(median([]), null);
  });

  test("median of an odd-length input is the middle value", () => {
    assert.equal(median([3, 1, 2]), 2);
  });

  test("median of an even-length input averages the middle pair", () => {
    assert.equal(median([4, 1, 3, 2]), 2.5);
  });

  test("median does not reorder the caller's array", () => {
    const values = [3, 1, 2];

    median(values);

    assert.deepEqual(values, [3, 1, 2]);
  });

  test("clampPercent pins a below-zero percentage to 0", () => {
    assert.equal(clampPercent(-11.11), 0);
  });

  test("clampPercent pins an above-hundred percentage to 100", () => {
    assert.equal(clampPercent(155.55), 100);
  });

  test("clampPercent leaves an in-range percentage untouched", () => {
    assert.equal(clampPercent(42.5), 42.5);
  });
});

describe("ISS-5303: ancestorAutonomy reports no estimate without evidence", () => {
  test("no prompts means null — the ancestor's hasEstimate:false", () => {
    assert.equal(ancestorAutonomy([], [at(0), at(MINUTE_MS)]), null);
  });

  test("no activity means null", () => {
    assert.equal(ancestorAutonomy([at(0)], []), null);
  });

  test("prompts that all fail to parse are the same as no prompts", () => {
    assert.equal(ancestorAutonomy(["not-a-timestamp"], [at(0)]), null);
  });

  test("a zero-span session scores 0 with the median term omitted", () => {
    assert.equal(ancestorAutonomy([at(0)], [at(0)]), 0);
  });
});

describe("ISS-5303: ancestorAutonomy weighs stretch length against steering", () => {
  test("one prompt then an hour of unattended activity saturates at 100", () => {
    assert.equal(ancestorAutonomy([at(0)], [at(0), at(60 * MINUTE_MS)]), 100);
  });

  test("two long stretches with light steering score high", () => {
    assert.equal(
      ancestorAutonomy(
        [at(0), at(10 * MINUTE_MS)],
        [at(0), at(20 * MINUTE_MS)]
      ),
      84
    );
  });

  test("the same episode count over short stretches scores far lower", () => {
    assert.ok(2 * MINUTE_MS < ANCESTOR_LONG_STRETCH_MS);
    assert.equal(
      ancestorAutonomy([at(0), at(2 * MINUTE_MS)], [at(0), at(4 * MINUTE_MS)]),
      12
    );
  });

  test("ten prompts inside 18 minutes bottom out the steering term", () => {
    const prompts = Array.from({ length: 10 }, (_, index) =>
      at(index * 2 * MINUTE_MS)
    );

    assert.equal(ancestorAutonomy(prompts, [at(0), at(18 * MINUTE_MS)]), 6);
  });

  test("prompts inside the burst window are one intervention, not two", () => {
    const activity = [at(0), at(20 * MINUTE_MS)];
    const merged = ancestorAutonomy(
      [at(0), at(ANCESTOR_PROMPT_BURST_MS - 30_000)],
      activity
    );
    const split = ancestorAutonomy(
      [at(0), at(ANCESTOR_PROMPT_BURST_MS + 10_000)],
      activity
    );

    assert.equal(merged, 100);
    assert.equal(split, 81);
  });
});

describe("ISS-5303: scoreSession over its scoring branches", () => {
  test("an empty shell reports unknown, not zero", () => {
    const scored = scoreSession(session({ id: "empty" }));

    assert.deepEqual(scored, {
      id: "empty",
      harness: "claude",
      headless: false,
      prompts: 0,
      autonomy: null,
      steeringEpisodes: null,
      ancestor: null,
      wallMinutes: 0,
    });
  });

  test("a headless run with no prompts is fully autonomous", () => {
    const scored = scoreSession(
      session({
        id: "headless",
        harness: null,
        headless: true,
        agentActivityTimestamps: [at(0), at(10 * MINUTE_MS)],
        activityTimestamps: [at(0), at(10 * MINUTE_MS)],
      })
    );

    assert.equal(scored.autonomy, 100);
    assert.equal(scored.steeringEpisodes, 0);
    assert.equal(scored.harness, null);
    assert.equal(scored.headless, true);
    assert.equal(scored.wallMinutes, 10);
    assert.equal(scored.ancestor, null);
  });

  test("an interactive run with no captured prompts reports unknown", () => {
    const scored = scoreSession(
      session({
        agentActivityTimestamps: [at(0), at(10 * MINUTE_MS)],
        activityTimestamps: [at(0), at(10 * MINUTE_MS)],
      })
    );

    assert.equal(scored.autonomy, null);
    assert.equal(scored.steeringEpisodes, null);
    assert.equal(scored.wallMinutes, 10);
  });

  test("a prompt the agent never answered scores 0, not null", () => {
    const scored = scoreSession(
      session({
        promptTimestamps: [at(0)],
        agentActivityTimestamps: [at(0)],
        activityTimestamps: [at(0)],
      })
    );

    assert.equal(scored.autonomy, 0);
    assert.equal(scored.steeringEpisodes, 0);
    assert.equal(scored.prompts, 1);
    assert.equal(scored.wallMinutes, 0);
    assert.equal(scored.ancestor, 0);
  });

  test("one prompt then ten minutes of agent work scores 100", () => {
    const scored = scoreSession(
      session({
        promptTimestamps: [at(0)],
        agentActivityTimestamps: [at(10 * MINUTE_MS)],
        activityTimestamps: [at(0), at(10 * MINUTE_MS)],
      })
    );

    assert.equal(scored.autonomy, 100);
    assert.equal(scored.steeringEpisodes, 0);
    assert.equal(scored.prompts, 1);
    assert.equal(scored.wallMinutes, 10);
    assert.equal(scored.ancestor, 85);
  });

  test("a steered run splits attended time away from the agent", () => {
    const scored = scoreSession(
      session({
        promptTimestamps: [at(0), at(3 * MINUTE_MS)],
        agentActivityTimestamps: [at(MINUTE_MS), at(4 * MINUTE_MS)],
        activityTimestamps: [
          at(0),
          at(MINUTE_MS),
          at(3 * MINUTE_MS),
          at(4 * MINUTE_MS),
        ],
      })
    );

    assert.equal(scored.autonomy, 50);
    assert.equal(scored.steeringEpisodes, 1);
    assert.equal(scored.prompts, 2);
    assert.equal(scored.wallMinutes, 4);
    assert.equal(scored.ancestor, 12);
  });

  test("the ancestor column reads activityTimestamps, not the agent stream", () => {
    const prompts = [at(0), at(10 * MINUTE_MS)];
    const agentOnly = [at(20 * MINUTE_MS)];
    const scored = scoreSession(
      session({
        promptTimestamps: prompts,
        agentActivityTimestamps: agentOnly,
        activityTimestamps: [...prompts, ...agentOnly],
      })
    );

    assert.equal(
      scored.ancestor,
      ancestorAutonomy(prompts, [...prompts, ...agentOnly])
    );
    assert.notEqual(scored.ancestor, ancestorAutonomy(prompts, agentOnly));
  });

  test("prompts counts raw timestamps while scoring uses only parseable ones", () => {
    const scored = scoreSession(
      session({
        promptTimestamps: ["not-a-timestamp", at(0)],
        agentActivityTimestamps: [at(10 * MINUTE_MS)],
        activityTimestamps: [at(0), at(10 * MINUTE_MS)],
      })
    );

    assert.equal(scored.prompts, 2);
    assert.equal(scored.autonomy, 100);
    assert.equal(scored.wallMinutes, 10);
    assert.equal(scored.ancestor, 85);
  });
});

describe("ISS-5303: text normalises a SQLite column value", () => {
  test("trims surrounding whitespace", () => {
    assert.equal(text("  claude  "), "claude");
  });

  test("a whitespace-only value is null, not an empty string", () => {
    assert.equal(text("   "), null);
  });

  test("an empty string is null", () => {
    assert.equal(text(""), null);
  });

  test("a non-string column value is null", () => {
    assert.equal(text(42), null);
    assert.equal(text(null), null);
    assert.equal(text(undefined), null);
    assert.equal(text(Buffer.from("claude")), null);
  });
});

describe("ISS-5303: the entrypoint actually uses the extracted lib", () => {
  const ENTRYPOINT = "autonomy-calibration.ts";
  const LIB = "autonomy-calibration-lib.ts";

  test("imports the scoring surface from the lib", () => {
    const names = namedImportsFrom(
      parseDesktopScript(ENTRYPOINT),
      "./autonomy-calibration-lib.js"
    );

    assert.deepEqual(names, ["SessionInput", "scoreSession", "text"]);
  });

  test("keeps no local copy of any moved helper", () => {
    const declared = declaredFunctionNames(parseDesktopScript(ENTRYPOINT));

    for (const moved of [
      "scoreSession",
      "ancestorAutonomy",
      "sortedTimes",
      "groupBursts",
      "median",
      "clampPercent",
      "text",
    ]) {
      assert.ok(
        !declared.includes(moved),
        `${ENTRYPOINT} redeclares ${moved} instead of importing it`
      );
    }
    assert.deepEqual(declared, ["main", "snapshotStore", "loadSessionInputs"]);
  });

  test("calls the imported text() when reading store columns", () => {
    assert.ok(
      calledIdentifiers(parseDesktopScript(ENTRYPOINT)).includes("text"),
      "loadSessionInputs no longer normalises columns through text()"
    );
  });

  test("the lib reuses the canonical math helpers rather than recreating them", () => {
    const source = parseDesktopScript(LIB);

    assert.deepEqual(namedImportsFrom(source, "@repo/api/src/utils/math"), [
      "clampPercent",
      "median",
    ]);
    const declared = declaredFunctionNames(source);
    assert.ok(!declared.includes("median"));
    assert.ok(!declared.includes("clampPercent"));
  });
});
