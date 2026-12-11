import assert from "node:assert/strict";
import { ArtifactRefTargetKind } from "@repo/api/src/types/session-artifact-link";
import { collectSessionToolUses } from "@repo/lib/harness/session-tool-uses";
import { describe, test } from "vitest";
import { extractArtifactRefs } from "../src/main/collectors/parsing/artifact-ref-extractor.js";
import {
  findProseBranchNames,
  findProsePrMentions,
  proseBlocks,
} from "../src/main/collectors/parsing/artifact-ref-prose-refs.js";
import type { ArtifactRefRecord } from "../src/main/collectors/parsing/artifact-ref-record.js";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import { makeSession as baseSession } from "./normalized-session-test-utils.js";

const NOW = "2026-01-01T12:00:00.000Z";
const REPO = "closedloop-ai/closedloop-ai";

function makeSession(
  overrides: Partial<NormalizedSession> = {}
): NormalizedSession {
  return baseSession({
    sessionId: "iss-5934-session",
    artifacts: { prs: [], issues: [], repo: REPO },
    ...overrides,
  });
}

function countingSubagentReads(session: NormalizedSession): {
  session: NormalizedSession;
  reads: () => number;
} {
  const subagents = session.subagents;
  let reads = 0;
  Object.defineProperty(session, "subagents", {
    configurable: true,
    get() {
      reads++;
      return subagents;
    },
  });
  return { session, reads: () => reads };
}

function fanOutSession(): NormalizedSession {
  return makeSession({
    messages: [
      {
        role: "assistant",
        timestamp: null,
        text: "Raised PR #4710 off branch feat/iss-5934-shared-scan.",
      },
    ],
    toolUses: [
      {
        name: "Bash",
        timestamp: null,
        id: "toolu_parent_1",
        input: { command: "git commit -m 'work'" },
        output: "[main abc1234] work",
      },
    ],
    subagents: [
      {
        id: "agent-1",
        name: "sub",
        toolUses: [
          {
            name: "Bash",
            timestamp: null,
            id: "toolu_sub_1",
            input: {
              command: "gh pr create --head feat/iss-5934-shared-scan",
            },
            output: `https://github.com/${REPO}/pull/4710`,
          },
        ],
      },
    ],
  });
}

function prNumbersInOrder(refs: ArtifactRefRecord[]): number[] {
  return refs
    .filter((r) => r.targetKind === ArtifactRefTargetKind.PullRequest)
    .map((r) => r.prNumber ?? -1);
}

describe("ISS-5934 — per-session work is derived once", () => {
  test("collectSessionToolUses reads the session once per call", () => {
    const { session, reads } = countingSubagentReads(fanOutSession());

    collectSessionToolUses(session);

    assert.equal(reads(), 1);
  });

  test("extractArtifactRefs collects the tool-use stream exactly once", () => {
    const { session, reads } = countingSubagentReads(fanOutSession());

    const refs = extractArtifactRefs(session, NOW);

    assert.equal(reads(), 1);
    assert.ok(
      refs.some(
        (r) =>
          r.targetKind === ArtifactRefTargetKind.PullRequest &&
          r.prNumber === 4710
      )
    );
  });

  test("the PR-url sweep keeps input-first order and dedups across both lists", () => {
    const session = makeSession({
      toolUses: [
        {
          name: "Bash",
          timestamp: null,
          input: { command: `echo https://github.com/${REPO}/pull/11` },
          output: `see https://github.com/${REPO}/pull/22 and https://github.com/${REPO}/pull/11`,
        },
      ],
    });

    assert.deepEqual(
      prNumbersInOrder(extractArtifactRefs(session, NOW)),
      [11, 22]
    );
  });
});

describe("ISS-5934 — prose entries are normalized once", () => {
  test("proseBlocks strips fenced code and splits on blank lines", () => {
    const blocks = proseBlocks(
      "PR #4710 is the base.\n```\nnot prose\n```\n\nBranch `feat/iss-5934-shared-scan` is pushed."
    );

    assert.deepEqual(blocks, [
      "PR #4710 is the base.",
      "Branch feat/iss-5934-shared-scan is pushed.",
    ]);
  });

  test("findProsePrMentions does not re-normalize the blocks it is given", () => {
    const mentions = findProsePrMentions(["```\nPR #4710 is the base."]);

    assert.deepEqual(mentions, [{ prNumber: 4710 }]);
  });

  test("findProseBranchNames does not re-normalize the blocks it is given", () => {
    const branches = findProseBranchNames([
      "```\nPushed the branch feat/iss-5934-shared-scan.",
    ]);

    assert.deepEqual(branches, ["feat/iss-5934-shared-scan"]);
  });

  test("both finders read the same blocks for one prose entry", () => {
    const blocks = proseBlocks(
      "Raised PR #4710 off branch feat/iss-5934-shared-scan."
    );

    assert.deepEqual(findProsePrMentions(blocks), [{ prNumber: 4710 }]);
    assert.deepEqual(findProseBranchNames(blocks), [
      "feat/iss-5934-shared-scan",
    ]);
  });
});
