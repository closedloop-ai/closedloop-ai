import assert from "node:assert/strict";
import { ArtifactRefTargetKind } from "@repo/api/src/types/session-artifact-link";
import { collectSessionToolUses } from "@repo/lib/harness/session-tool-uses";
import type { NormalizedToolUse } from "@repo/lib/harness/types";
import { describe, test } from "vitest";
import { extractArtifactRefs } from "../src/main/collectors/parsing/artifact-ref-extractor.js";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import {
  MONITORED_ACTIVITY_TEST_ACTION_AT as ACTION_AT,
  MONITORED_ACTIVITY_TEST_BRANCH as BRANCH,
  monitoredActivityCarrierFor as carrierFor,
  makeMonitoredActivityTestSession as makeSession,
  MONITORED_ACTIVITY_TEST_READ_AT as READ_AT,
  monitoredActivityRefFor as refFor,
} from "./support/monitored-session-activity-fixtures.js";

const CHILD_AGENT_ID = "codex-child-iss-14756";
const LATER_ACTION_AT = "2026-08-12T12:09:00.000Z";
const PUSH_OUTPUT = `* [new branch] ${BRANCH} -> ${BRANCH}`;

const rootTool = (command: string): NormalizedToolUse => ({
  name: "shell",
  timestamp: READ_AT,
  input: { command },
  output: "",
});

const childPush: NormalizedToolUse = {
  name: "shell",
  subagentId: CHILD_AGENT_ID,
  timestamp: ACTION_AT,
  input: { command: `git push origin ${BRANCH}` },
  output: PUSH_OUTPUT,
};

describe("ISS-14756 content-derived ids for tool uses with no provider id", () => {
  test("a folded child's push keeps its id when the root grew before re-parse", () => {
    const before = makeSession({
      toolUses: [rootTool("ls"), childPush],
    });
    const after = makeSession({
      toolUses: [rootTool("ls"), rootTool("pwd"), childPush],
    });

    assert.deepEqual(
      [pushToolIndex(before), pushToolIndex(after)],
      [1, 2],
      "the root's growth must renumber the push, or this case proves nothing"
    );
    const beforeIds = branchEventIds(before);
    assert.equal(beforeIds.length, 1);
    assert.deepEqual(branchEventIds(after), beforeIds);
  });

  test("two different id-less pushes get two ids, even at one instant", () => {
    const events = branchEvents(
      makeSession({
        toolUses: [
          childPush,
          {
            ...childPush,
            input: { command: `git push --force-with-lease origin ${BRANCH}` },
          },
          { ...childPush, timestamp: LATER_ACTION_AT },
        ],
      })
    );

    assert.equal(new Set(events.map((event) => event.sourceEventId)).size, 3);
    assert.deepEqual(events.map((event) => event.occurredAt).sort(), [
      ACTION_AT,
      ACTION_AT,
      LATER_ACTION_AT,
    ]);
  });
});

function pushToolIndex(session: NormalizedSession): number | undefined {
  return collectSessionToolUses(session).find(({ tu }) => tu === childPush)
    ?.toolIndex;
}

function branchEvents(session: NormalizedSession) {
  return carrierFor(
    refFor(extractArtifactRefs(session), ArtifactRefTargetKind.Branch, BRANCH)
  ).events;
}

function branchEventIds(session: NormalizedSession): string[] {
  return branchEvents(session).map((event) => event.sourceEventId);
}
