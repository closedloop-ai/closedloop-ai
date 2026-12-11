import assert from "node:assert/strict";
import { isShellCommandToolUse } from "@repo/lib/harness/parser-utils";
import { afterEach, describe, test } from "vitest";
import { parseGrokSession } from "../src/main/collectors/grok/grok-parser.js";
import { extractArtifactRefs } from "../src/main/collectors/parsing/artifact-ref-extractor.js";
import {
  chunk,
  type Json,
  SESSION_ID,
  SUMMARY,
  update,
  writeSession,
} from "./grok-session-fixtures.js";
import {
  cleanupTempDirs,
  makeTempDir,
} from "./normalized-session-test-utils.js";

const GROK_SHELL_TOOL = "run_terminal_command";
const BRANCH = "feat/grok-branch";
const SHA = "abc1234def";

afterEach(async () => {
  await cleanupTempDirs();
});

function shellCall(
  seconds: number,
  callId: string,
  command: string,
  outputText: string
): Json[] {
  return [
    update(seconds, {
      sessionUpdate: "tool_call",
      toolCallId: callId,
      title: "Run Command",
      rawInput: { command, description: "run it" },
      _meta: {
        "x.ai/tool": {
          name: GROK_SHELL_TOOL,
          kind: "execute",
          namespace: "grok_build",
          label: "Run Command",
        },
      },
    }),
    update(seconds, {
      sessionUpdate: "tool_call_update",
      toolCallId: callId,
      status: "completed",
      rawOutput: { type: "Text", text: outputText },
    }),
  ];
}

describe("Grok shell commands reach artifact extraction", () => {
  test("a run_terminal_command commit and branch checkout yield commit and branch refs", async () => {
    const root = makeTempDir("grok-shell-refs-");
    const source = writeSession(root, SESSION_ID, {
      summary: SUMMARY,
      updates: [
        update(0, chunk("user_message_chunk", "ship it")),
        ...shellCall(
          1,
          "call-checkout",
          `git checkout -b ${BRANCH}`,
          `Switched to a new branch '${BRANCH}'`
        ),
        ...shellCall(
          2,
          "call-commit",
          'git commit -m "Add the thing"',
          `[${BRANCH} ${SHA}] Add the thing\n 1 file changed`
        ),
      ],
    });

    const session = await parseGrokSession(source);
    assert.ok(session);
    assert.deepEqual(
      session.toolUses.map((t) => [t.name, isShellCommandToolUse(t)]),
      [
        [GROK_SHELL_TOOL, true],
        [GROK_SHELL_TOOL, true],
      ]
    );

    const refs = extractArtifactRefs(session);
    const commit = refs.find((r) => r.targetKind === "commit");
    assert.equal(commit?.sha, SHA);
    const createdBranches = refs.filter(
      (r) => r.targetKind === "branch" && r.branchName === BRANCH
    );
    assert.ok(
      createdBranches.length > 0,
      "the checkout and commit name the new branch"
    );
  });
});
