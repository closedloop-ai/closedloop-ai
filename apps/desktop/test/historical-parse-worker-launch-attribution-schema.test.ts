import assert from "node:assert/strict";
import { LaunchThreadSource } from "@repo/lib/harness/launch-attribution";
import { test } from "vitest";
import {
  HistoricalParseWorkerResponseType,
  historicalParseWorkerResponseSchema,
} from "../src/main/collectors/engine/historical-parse-worker-protocol.js";
import {
  makeSession,
  parsedSessions,
} from "./historical-parse-worker-response-support.js";

function responseWithDepth(sessionId: string, depth: number) {
  return historicalParseWorkerResponseSchema.safeParse({
    type: HistoricalParseWorkerResponseType.Parsed,
    requestId: "historical-parse-1",
    sessions: [
      {
        ...makeSession(sessionId),
        harnessLaunchAttribution: {
          threadSource: LaunchThreadSource.Subagent,
          depth,
        },
      },
    ],
  });
}

test("worker boundary rejects a negative harnessLaunchAttribution depth", () => {
  assert.equal(responseWithDepth("worker-negative-depth", -1).success, false);
});

test("worker boundary rejects a fractional harnessLaunchAttribution depth", () => {
  assert.equal(
    responseWithDepth("worker-fractional-depth", 1.5).success,
    false
  );
});

function responseWithPosition(
  sessionId: string,
  firstAttributedRecordIndex: unknown,
  observedRecordCount: unknown
) {
  return historicalParseWorkerResponseSchema.safeParse({
    type: HistoricalParseWorkerResponseType.Parsed,
    requestId: "historical-parse-1",
    sessions: [
      {
        ...makeSession(sessionId),
        harnessLaunchAttribution: {
          threadSource: LaunchThreadSource.Unstated,
          firstAttributedSkill: "cl-produce",
          observedSkillCount: 1,
          firstAttributedRecordIndex,
          observedRecordCount,
        },
      },
    ],
  });
}

test("worker boundary carries a deep attribution position through intact", () => {
  const result = responseWithPosition("worker-deep-position", 251, 381);
  const facet = parsedSessions(result)[0]?.harnessLaunchAttribution;

  assert.deepEqual(facet, {
    threadSource: LaunchThreadSource.Unstated,
    firstAttributedSkill: "cl-produce",
    observedSkillCount: 1,
    firstAttributedRecordIndex: 251,
    observedRecordCount: 381,
  });
});

test("worker boundary rejects a 0 attribution index, which no 1-based ordinal can be", () => {
  assert.equal(
    responseWithPosition("worker-zero-index", 0, 381).success,
    false
  );
});

test("worker boundary rejects a 0 observed record count on a facet that named a skill", () => {
  assert.equal(responseWithPosition("worker-zero-count", 1, 0).success, false);
});

test("worker boundary rejects a null position rather than persisting it", () => {
  assert.equal(
    responseWithPosition("worker-null-index", null, 381).success,
    false
  );
  assert.equal(
    responseWithPosition("worker-null-count", 251, null).success,
    false
  );
});

function responseWithPositionFacet(
  sessionId: string,
  position: Record<string, unknown>
) {
  return historicalParseWorkerResponseSchema.safeParse({
    type: HistoricalParseWorkerResponseType.Parsed,
    requestId: "historical-parse-1",
    sessions: [
      {
        ...makeSession(sessionId),
        harnessLaunchAttribution: {
          threadSource: LaunchThreadSource.Unstated,
          firstAttributedSkill: "cl-produce",
          observedSkillCount: 1,
          ...position,
        },
      },
    ],
  });
}

test("worker boundary rejects an attribution index past its own record count", () => {
  assert.equal(
    responseWithPosition("worker-index-past-count", 251, 3).success,
    false
  );
});

test("worker boundary accepts an attribution on the final record", () => {
  assert.equal(
    responseWithPosition("worker-index-equals-count", 381, 381).success,
    true
  );
});

test("worker boundary rejects a position stated on one side only", () => {
  assert.equal(
    responseWithPositionFacet("worker-index-only", {
      firstAttributedRecordIndex: 251,
    }).success,
    false
  );
  assert.equal(
    responseWithPositionFacet("worker-count-only", {
      observedRecordCount: 381,
    }).success,
    false
  );
});

test("worker boundary accepts a facet that states neither position member", () => {
  assert.equal(
    responseWithPositionFacet("worker-no-position", {}).success,
    true
  );
});

test("worker boundary accepts a harnessLaunchAttribution depth of 0", () => {
  const result = responseWithDepth("worker-zero-depth", 0);

  assert.equal(result.success, true);
  assert.equal(
    parsedSessions(result)[0]?.harnessLaunchAttribution?.depth,
    0,
    "a depth of 0 must survive the .strict() boundary intact"
  );
});
