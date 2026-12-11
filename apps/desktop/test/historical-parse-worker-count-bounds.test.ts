import assert from "node:assert/strict";
import { LaunchThreadSource } from "@repo/lib/harness/launch-attribution";
import { describe, test } from "vitest";
import { normalizedSessionSchema } from "../src/main/collectors/engine/historical-parse-worker-session-schema.js";
import { SESSION_PROJECTION_VALIDATORS } from "../src/main/collectors/engine/session-projection-gate.js";
import { makePopulatedSession } from "./normalized-session-test-utils.js";

const IMPOSSIBLE_COUNTS: [string, number][] = [
  ["a negative count", -1],
  ["a fractional count", 1.5],
  ["an infinite count", Number.POSITIVE_INFINITY],
  ["a magnitude past the safe-integer range", 1e300],
];

const [sessionValidator] = SESSION_PROJECTION_VALIDATORS;
const ASSISTANT_MESSAGES_PATTERN = /assistantMessages/;

function gateVerdict(candidate: ReturnType<typeof makePopulatedSession>) {
  if (!sessionValidator) {
    throw new Error("the session projection gate must carry a validator");
  }
  return sessionValidator.validate(candidate);
}

describe("ISS-9047: derived-session count fields are bounded", () => {
  test("a well-formed session still passes both consumers", () => {
    const candidate = makePopulatedSession();

    assert.equal(normalizedSessionSchema.safeParse(candidate).success, true);
    assert.equal(gateVerdict(candidate).valid, true);
  });

  for (const [label, value] of IMPOSSIBLE_COUNTS) {
    test(`the worker boundary refuses ${label} on userMessages`, () => {
      const candidate = makePopulatedSession({ userMessages: value });

      assert.equal(normalizedSessionSchema.safeParse(candidate).success, false);
    });

    test(`the promotion gate refuses ${label} on assistantMessages`, () => {
      const verdict = gateVerdict(
        makePopulatedSession({ assistantMessages: value })
      );

      assert.equal(verdict.valid, false);
      assert.match(verdict.reason ?? "", ASSISTANT_MESSAGES_PATTERN);
    });
  }

  for (const [label, value] of IMPOSSIBLE_COUNTS) {
    test(`the worker boundary refuses ${label} on observedSkillCount`, () => {
      const candidate = makePopulatedSession({
        harnessLaunchAttribution: {
          threadSource: LaunchThreadSource.Unstated,
          firstAttributedSkill: "some-skill",
          observedSkillCount: value,
        },
      });

      assert.equal(normalizedSessionSchema.safeParse(candidate).success, false);
    });

    test(`the worker boundary refuses ${label} on modelContextWindow`, () => {
      const candidate = makePopulatedSession({ modelContextWindow: value });

      assert.equal(normalizedSessionSchema.safeParse(candidate).success, false);
    });
  }

  for (const [label, value] of [
    ...IMPOSSIBLE_COUNTS,
    ["a zeroth position", 0],
  ] as [string, number][]) {
    test(`the worker boundary refuses ${label} on the attribution position pair`, () => {
      const candidate = makePopulatedSession({
        harnessLaunchAttribution: {
          threadSource: LaunchThreadSource.Unstated,
          firstAttributedRecordIndex: value,
          observedRecordCount: value,
        },
      });

      assert.equal(normalizedSessionSchema.safeParse(candidate).success, false);
    });
  }

  test("a well-formed attribution and context window still pass", () => {
    const candidate = makePopulatedSession({
      harnessLaunchAttribution: {
        threadSource: LaunchThreadSource.Unstated,
        firstAttributedSkill: "some-skill",
        observedSkillCount: 2,
        firstAttributedRecordIndex: 251,
        observedRecordCount: 381,
      },
      modelContextWindow: 200_000,
    });

    assert.equal(normalizedSessionSchema.safeParse(candidate).success, true);
  });

  test("a nested diffStats count is bounded too, not just the top-level pair", () => {
    const candidate = makePopulatedSession({
      diffStats: { filesChanged: 1, linesAdded: -4, linesRemoved: 0 },
    });

    assert.equal(normalizedSessionSchema.safeParse(candidate).success, false);
    assert.equal(gateVerdict(candidate).valid, false);
  });
});
