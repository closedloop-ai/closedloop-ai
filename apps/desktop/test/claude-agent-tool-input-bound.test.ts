import assert from "node:assert/strict";
import { test } from "vitest";
import { parseSessionFile as parseClaudeFile } from "../src/main/collectors/claude/claude-parser.js";
import { MAX_STRINGIFIED_CHARS } from "../src/main/collectors/parsing/subagent-tool-serialization.js";
import { writeClaudeTranscript } from "./normalized-session-test-utils.js";
import {
  assistantLine,
  DELEGATING_ONLY_PARENT,
} from "./sidecar-diff-stats-fixtures.js";

function oversizedWriteBlock(id: string) {
  return {
    type: "tool_use",
    id,
    name: "Write",
    input: {
      file_path: "/repo/src/generated.ts",
      content: `// ${"x".repeat(MAX_STRINGIFIED_CHARS * 3)}`,
    },
  };
}

function smallWriteBlock(id: string) {
  return {
    type: "tool_use",
    id,
    name: "Write",
    input: { file_path: "/repo/src/small.ts", content: "ok" },
  };
}

test("ISS-6480: an agent tool input over the old bound survives whole", async () => {
  const sessionId = "sess-input-bound";
  const filePath = writeClaudeTranscript(sessionId, DELEGATING_ONLY_PARENT, {
    subagents: {
      lane: [
        assistantLine("sub-u1", "req_sub", "msg_sub", [
          oversizedWriteBlock("toolu_over_bound"),
          smallWriteBlock("toolu_under_bound"),
        ]),
      ],
    },
  });

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);
  const agent = (parsed.subagents ?? []).find((s) => s.id === "agent-lane");
  assert.ok(agent, "the agent file must produce a sub-agent row");

  const over = (agent.toolUses ?? []).find((t) => t.id === "toolu_over_bound");
  const under = (agent.toolUses ?? []).find(
    (t) => t.id === "toolu_under_bound"
  );

  assert.ok(over, "the over-bound tool use must still be recorded");
  assert.ok(under, "the under-bound tool use must still be recorded");

  assert.deepEqual(
    over.input,
    oversizedWriteBlock("toolu_over_bound").input,
    "an input over the old bound must now be kept verbatim, not dropped"
  );
  assert.ok(
    JSON.stringify(over.input).length > MAX_STRINGIFIED_CHARS,
    "the fixture must still exceed the bound, or this test proves nothing"
  );

  assert.deepEqual(
    under.input,
    { file_path: "/repo/src/small.ts", content: "ok" },
    "an input inside the bound must survive intact"
  );
});
