import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  GH_PR_CREATE_REGEX,
  GH_PR_REVIEW_CMD_RE,
} from "../src/main/collectors/parsing/artifact-ref-command-patterns.js";
import { extractArtifactRefs } from "../src/main/collectors/parsing/artifact-ref-extractor.js";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import { makeSession as baseSession } from "./normalized-session-test-utils.js";
import { measuredWhitespaceCommand } from "./support/measured-rebuild-session.js";

const NOW = "2024-01-01T12:00:00.000Z";
const REPO = "closedloop-ai/closedloop-ai";

const MULTI_EQUALS_TOKENS = 14;
const MULTI_EQUALS_COMMAND = `\n${Array.from(
  { length: MULTI_EQUALS_TOKENS },
  () => "a=b=c=d=e=f=g=h"
).join(" ")} tail`;

const HEREDOC_ASSIGNMENT_LINES = 8000;
const HEREDOC_COMMAND = `cat <<EOF\n${Array.from(
  { length: HEREDOC_ASSIGNMENT_LINES },
  (_, i) => `KEY${i}=value${i}`
).join("\n")}\nEOF`;

function makeSession(
  overrides: Partial<NormalizedSession> = {}
): NormalizedSession {
  return baseSession({
    sessionId: "iss6003-backtracking",
    name: "test",
    cwd: null,
    model: null,
    startedAt: "2024-01-01T00:00:00.000Z",
    endedAt: null,
    ...overrides,
  });
}

describe("gh pr command-position anchor", () => {
  for (const [shape, command] of [
    ["=-dense tokens", MULTI_EQUALS_COMMAND],
    ["a heredoc of KEY=value lines", HEREDOC_COMMAND],
    ["a long whitespace run full of newlines", measuredWhitespaceCommand()],
  ] as const) {
    test(`${shape}: terminates through the real extractor`, () => {
      const refs = extractArtifactRefs(
        makeSession({
          toolUses: [
            {
              name: "Bash",
              timestamp: null,
              input: { command },
              output: "",
              gitBranch: null,
            },
          ],
        }),
        NOW
      );
      assert.equal(
        refs.filter((r) => r.targetKind === "pull_request").length,
        0,
        "a command that runs no gh pr subcommand yields no PR ref"
      );
    });
  }

  test("still recognizes a review command behind env assignments", () => {
    const refs = extractArtifactRefs(
      makeSession({
        cwd: "/work/closedloop-ai",
        artifacts: { prs: [], issues: [], repo: REPO },
        toolUses: [
          {
            name: "Bash",
            timestamp: null,
            input: {
              command: "\nGH_TOKEN=x PAGER=cat gh pr view 4242 --json title",
            },
            output: "Title: Some reviewed PR\n",
          },
        ],
      }),
      NOW
    );
    const reviewed = refs.find(
      (r) => r.targetKind === "pull_request" && r.prNumber === 4242
    );
    assert.equal(
      reviewed?.relation,
      "reviewed",
      "the env-assignment prefix must not stop the review from being recognized"
    );
  });

  test("an env-assignment VALUE may still carry '=' signs", () => {
    assert.ok(GH_PR_CREATE_REGEX.test("\nOPTS=a=b=c gh pr create --fill"));
    assert.ok(GH_PR_CREATE_REGEX.test("\nFOO=1 BAR=2 gh pr create --fill"));
    assert.ok(GH_PR_CREATE_REGEX.test("gh pr create --fill"));
    assert.ok(GH_PR_CREATE_REGEX.test("cd x && gh pr create"));
  });

  test("the env-assignment prefix is bounded, and the bound covers real commands", () => {
    const eight = Array.from({ length: 8 }, (_, i) => `K${i}=v${i}`).join(" ");
    assert.ok(
      GH_PR_CREATE_REGEX.test(`\n${eight} gh pr create --fill`),
      "a prefix at the bound must still classify"
    );
    const nine = `${eight} K8=v8`;
    assert.equal(
      GH_PR_CREATE_REGEX.test(`\n${nine} gh pr create --fill`),
      false
    );
  });

  test("the env-assignment NAME may not itself contain '='", () => {
    for (const notAnAssignment of [
      "\n=a=b gh pr create --fill",
      "\n==== gh pr create --fill",
    ]) {
      assert.equal(
        GH_PR_CREATE_REGEX.test(notAnAssignment),
        false,
        "a token whose first '=' is at index 0 is not an env assignment"
      );
    }
  });

  test("ISS-14572: whitespace holding newlines or tabs between the anchor and gh still classifies", () => {
    for (const command of [
      "cd x;\n\n   gh pr create --fill",
      "cd x;  \t  gh pr create --fill",
      "cd x &&   \n   FOO=1 gh pr create --fill",
      "\n \n\t\n   gh pr create --fill",
    ]) {
      assert.ok(GH_PR_CREATE_REGEX.test(command), JSON.stringify(command));
    }
    assert.ok(GH_PR_REVIEW_CMD_RE.test("cd x;\n \t gh pr view 42"));
  });

  test("a space-preceded mention is still not a command", () => {
    assert.equal(
      GH_PR_CREATE_REGEX.test('echo "run gh pr create later"'),
      false
    );
  });
});
