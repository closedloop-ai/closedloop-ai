import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "vitest";
import { parseSessionFile as parseClaudeFile } from "../src/main/collectors/claude/claude-parser.js";
import { writeClaudeTranscript } from "./normalized-session-test-utils.js";
import {
  assistantLine,
  DELEGATING_ONLY_PARENT,
  editBlock,
  INPUT_TOKENS_PER_TURN,
  MODEL,
  skillBlock,
} from "./sidecar-diff-stats-fixtures.js";

function sidecarPath(parentFile: string, sessionId: string, name: string) {
  return path.join(
    path.dirname(parentFile),
    sessionId,
    "subagents",
    `agent-${name}.jsonl`
  );
}

async function parseCountingOpensOf(parentFile: string, target: string) {
  const originalOpen = fs.open;
  let opens = 0;
  const counting = Object.assign(
    (...args: unknown[]) => {
      if (args[0] === target) {
        opens++;
      }
      return Reflect.apply(originalOpen, fs, args);
    },
    { __promisify__: originalOpen.__promisify__ }
  );
  fs.open = counting;
  try {
    return { parsed: await parseClaudeFile(parentFile), opens };
  } finally {
    fs.open = originalOpen;
  }
}

test("ISS-5542: a sidecar transcript is opened once per import, not twice", async () => {
  const sessionId = "sess-single-read";
  const filePath = writeClaudeTranscript(sessionId, DELEGATING_ONLY_PARENT, {
    subagents: {
      lane: [
        assistantLine("sub-u1", "req_sub", "msg_sub", [
          editBlock("toolu_single_read", "/repo/src/lane.ts"),
          skillBlock("toolu_single_read_skill", "lane-skill"),
        ]),
      ],
    },
  });
  const subFile = sidecarPath(filePath, sessionId, "lane");

  const { parsed, opens } = await parseCountingOpensOf(filePath, subFile);

  assert.equal(
    opens,
    1,
    "the sidecar must be streamed once — the tool-use extraction now folds into the pass that already reads every line"
  );

  assert.ok(parsed);
  const subagent = (parsed.subagents ?? []).find((s) => s.id === "agent-lane");
  assert.ok(subagent, "the sidecar must produce a sub-agent row");
  assert.deepEqual(
    (subagent.toolUses ?? []).map((toolUse) => toolUse.name),
    ["Edit", "Skill"],
    "both sidecar tool uses must survive the collapsed pass"
  );
  assert.deepEqual(
    parsed.skills.map((skill) => skill.name),
    ["lane-skill"],
    "the merged records must still reach the session skills projection"
  );
});

test("ISS-6454: a malformed sidecar line is skipped, not a whole-file bail", async () => {
  const sessionId = "sess-malformed-sidecar";
  const filePath = writeClaudeTranscript(sessionId, DELEGATING_ONLY_PARENT, {
    subagents: {
      lane: [
        assistantLine("sub-u1", "req_sub_a", "msg_sub_a", [
          editBlock("toolu_before_corruption", "/repo/src/before.ts"),
        ]),
        assistantLine("sub-u2", "req_sub_b", "msg_sub_b", [
          editBlock("toolu_after_corruption", "/repo/src/after.ts"),
        ]),
      ],
    },
  });
  const subFile = sidecarPath(filePath, sessionId, "lane");
  const [firstLine, secondLine] = fs
    .readFileSync(subFile, "utf8")
    .trimEnd()
    .split("\n");
  fs.writeFileSync(
    subFile,
    `${firstLine}\n{"type":"assistant","message":{"content":[{"type":"too\n${secondLine}\n`,
    "utf8"
  );

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);

  const subagent = (parsed.subagents ?? []).find((s) => s.id === "agent-lane");
  assert.ok(subagent, "the sidecar must still produce a sub-agent row");
  assert.deepEqual(
    (subagent.toolUses ?? []).map((toolUse) => toolUse.name),
    ["Edit", "Edit"],
    "the tool uses before AND after the malformed line must both survive it"
  );

  assert.equal(parsed.parseQuality?.malformedLines, 1);
  assert.equal(
    parsed.tokensByModel[MODEL]?.input,
    INPUT_TOKENS_PER_TURN * 3,
    "the parent turn plus both readable sidecar turns must still be folded"
  );
});
