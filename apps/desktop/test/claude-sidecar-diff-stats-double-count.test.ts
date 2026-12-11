import assert from "node:assert/strict";
import { test } from "vitest";
import { parseSessionFile as parseClaudeFile } from "../src/main/collectors/claude/claude-parser.js";
import { writeClaudeTranscript } from "./normalized-session-test-utils.js";
import {
  assistantLine,
  DELEGATING_ONLY_PARENT,
  editBlock,
  INPUT_TOKENS_PER_TURN,
  MODEL,
  malformedEditBlock,
  OPENING_USER_LINE,
  OUTPUT_TOKENS_PER_TURN,
  parentTurn,
  skillBlock,
  writeBlock,
} from "./sidecar-diff-stats-fixtures.js";

const ONE_EDIT_DIFF_STATS = {
  filesChanged: 1,
  linesAdded: 2,
  linesRemoved: 1,
};

type BilledUsage = { input: number; output: number; turns: number };

function billedUsage(parsed: {
  tokensByModel: Record<string, { input: number; output: number }>;
  tokenSeries: unknown[];
}): BilledUsage {
  return {
    input: parsed.tokensByModel[MODEL]?.input ?? 0,
    output: parsed.tokensByModel[MODEL]?.output ?? 0,
    turns: parsed.tokenSeries.length,
  };
}

function billedFor(turns: number): BilledUsage {
  return {
    input: INPUT_TOKENS_PER_TURN * turns,
    output: OUTPUT_TOKENS_PER_TURN * turns,
    turns,
  };
}

test("ISS-5426: a sub-agent present BOTH inline and as a sidecar contributes its lines once", async () => {
  const sharedEdit = editBlock("toolu_dual_represented", "/repo/src/dual.ts");
  const subagentLine = assistantLine(
    "sub-u1",
    "req_sub",
    "msg_sub",
    [sharedEdit],
    { isSidechain: true, agentId: "lane" }
  );

  const filePath = writeClaudeTranscript(
    "sess-dual-representation",
    [...DELEGATING_ONLY_PARENT, subagentLine],
    { subagents: { lane: [subagentLine] } }
  );

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);

  assert.deepEqual(parsed.diffStats, ONE_EDIT_DIFF_STATS);

  assert.deepEqual(billedUsage(parsed), billedFor(2));
});

test("ISS-5426: a sub-agent's dual representation still bills its OWN row in full", async () => {
  const sharedEdit = editBlock("toolu_row_intact", "/repo/src/row.ts");
  const subagentLine = assistantLine(
    "sub-u1",
    "req_sub",
    "msg_sub",
    [sharedEdit],
    { isSidechain: true, agentId: "lane" }
  );

  const filePath = writeClaudeTranscript(
    "sess-dual-subagent-row",
    [...DELEGATING_ONLY_PARENT, subagentLine],
    { subagents: { lane: [subagentLine] } }
  );

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);
  assert.deepEqual(billedUsage(parsed), billedFor(2));

  const subagent = (parsed.subagents ?? []).find((s) => s.id === "agent-lane");
  assert.ok(subagent, "the sidecar must still produce a sub-agent row");
  assert.equal(
    subagent.tokensByModel?.[MODEL]?.output,
    OUTPUT_TOKENS_PER_TURN,
    "the sub-agent's own row keeps the round-trip it performed"
  );
});

test("ISS-5426: a sub-agent that exists ONLY as a sidecar is still fully counted", async () => {
  const filePath = writeClaudeTranscript(
    "sess-sidecar-only",
    DELEGATING_ONLY_PARENT,
    {
      subagents: {
        lane: [
          assistantLine(
            "sub-u1",
            "req_sub",
            "msg_sub",
            [editBlock("toolu_sidecar_only", "/repo/src/only-sidecar.ts")],
            { isSidechain: true, agentId: "lane" }
          ),
        ],
      },
    }
  );

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);
  assert.deepEqual(parsed.diffStats, ONE_EDIT_DIFF_STATS);
  assert.deepEqual(billedUsage(parsed), billedFor(2));
});

test("ISS-5426: a parent's own inline edit never suppresses a DIFFERENT sidecar edit", async () => {
  const sharedPath = "/repo/src/shared.ts";
  const filePath = writeClaudeTranscript(
    "sess-distinct-ids-same-file",
    [OPENING_USER_LINE, parentTurn([editBlock("toolu_parent", sharedPath)])],
    {
      subagents: {
        lane: [
          assistantLine(
            "sub-u1",
            "req_sub",
            "msg_sub",
            [editBlock("toolu_sub", sharedPath)],
            { isSidechain: true, agentId: "lane" }
          ),
        ],
      },
    }
  );

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);
  assert.deepEqual(parsed.diffStats, {
    filesChanged: 1,
    linesAdded: 4,
    linesRemoved: 2,
  });
});

test("ISS-5426: one record carried by TWO sidecar files contributes its lines once", async () => {
  const sharedEdit = editBlock("toolu_carried_twice", "/repo/src/nested.ts");

  const filePath = writeClaudeTranscript(
    "sess-cross-sidecar-duplicate",
    DELEGATING_ONLY_PARENT,
    {
      subagents: {
        outer: [
          assistantLine("outer-u1", "req_outer", "msg_outer", [sharedEdit], {
            isSidechain: true,
            agentId: "inner",
          }),
        ],
        inner: [
          assistantLine("inner-u1", "req_inner", "msg_inner", [sharedEdit], {
            isSidechain: true,
            agentId: "inner",
          }),
        ],
      },
    }
  );

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);
  assert.deepEqual(parsed.diffStats, ONE_EDIT_DIFF_STATS);
  assert.deepEqual(billedUsage(parsed), billedFor(3));
});

test("ISS-5426: a replayed sidecar line with NO tool_use id still contributes once", async () => {
  const idlessEdit = {
    type: "tool_use",
    name: "Edit",
    input: {
      file_path: "/repo/src/idless.ts",
      old_string: "alpha",
      new_string: "beta\ngamma",
    },
  };
  const replayedLine = assistantLine(
    "sub-idless-uuid",
    "req_sub",
    "msg_sub",
    [idlessEdit, skillBlock(undefined, "idless-skill")],
    { isSidechain: true, agentId: "lane" }
  );

  const filePath = writeClaudeTranscript(
    "sess-replayed-idless",
    DELEGATING_ONLY_PARENT,
    { subagents: { lane: [replayedLine, replayedLine] } }
  );

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);
  assert.deepEqual(parsed.diffStats, ONE_EDIT_DIFF_STATS);

  const subagent = (parsed.subagents ?? []).find((s) => s.id === "agent-lane");
  assert.ok(subagent, "the sidecar must produce a sub-agent row");
  assert.deepEqual(
    (subagent.toolUses ?? []).map((toolUse) => toolUse.name),
    ["Edit", "Skill"],
    "a replayed idless tool use must be merged once, not once per replay"
  );
  assert.deepEqual(
    parsed.skills.map((skill) => skill.name),
    ["idless-skill"]
  );
});

test("ISS-5426: two DISTINCT idless sidecar tool uses are both merged", async () => {
  const filePath = writeClaudeTranscript(
    "sess-distinct-idless",
    DELEGATING_ONLY_PARENT,
    {
      subagents: {
        lane: [
          assistantLine(
            "sub-idless-a",
            "req_a",
            "msg_a",
            [skillBlock(undefined, "first-skill")],
            { isSidechain: true, agentId: "lane" }
          ),
          assistantLine(
            "sub-idless-b",
            "req_b",
            "msg_b",
            [skillBlock(undefined, "second-skill")],
            { isSidechain: true, agentId: "lane" }
          ),
        ],
      },
    }
  );

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);
  assert.deepEqual(
    parsed.skills.map((skill) => skill.name),
    ["first-skill", "second-skill"]
  );
  assert.deepEqual(billedUsage(parsed), billedFor(3));
});

test("ISS-5426: a duplicated Write still advances the baseline the NEXT Write diffs from", async () => {
  const target = "/repo/src/state.ts";
  const duplicatedWrite = assistantLine(
    "sub-u1",
    "req_sub_1",
    "msg_sub_1",
    [writeBlock("toolu_w1", target, "one\ntwo\nthree")],
    { isSidechain: true, agentId: "lane" }
  );
  const followUpWrite = assistantLine(
    "sub-u2",
    "req_sub_2",
    "msg_sub_2",
    [writeBlock("toolu_w2", target, "one\ntwo")],
    { isSidechain: true, agentId: "lane" }
  );

  const filePath = writeClaudeTranscript(
    "sess-duplicated-write-baseline",
    [...DELEGATING_ONLY_PARENT, duplicatedWrite],
    { subagents: { lane: [duplicatedWrite, followUpWrite] } }
  );

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);
  assert.deepEqual(parsed.diffStats, {
    filesChanged: 1,
    linesAdded: 3,
    linesRemoved: 1,
  });
  assert.deepEqual(billedUsage(parsed), billedFor(3));
});

test("ISS-5426: a MALFORMED inline record never suppresses the sidecar's valid copy", async () => {
  const sharedId = "toolu_recovered";
  const target = "/repo/src/recovered.ts";
  const corruptInline = assistantLine(
    "sub-u1",
    "req_sub_1",
    "msg_sub_1",
    [malformedEditBlock(sharedId, target)],
    { isSidechain: true, agentId: "lane" }
  );
  const intactSidecar = assistantLine(
    "sub-u2",
    "req_sub_2",
    "msg_sub_2",
    [editBlock(sharedId, target)],
    { isSidechain: true, agentId: "lane" }
  );

  const filePath = writeClaudeTranscript(
    "sess-malformed-inline-claim",
    [...DELEGATING_ONLY_PARENT, corruptInline],
    { subagents: { lane: [intactSidecar] } }
  );

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);
  assert.deepEqual(parsed.diffStats, ONE_EDIT_DIFF_STATS);
});

test("ISS-5426: a WELL-FORMED inline record does still suppress the sidecar copy", async () => {
  const sharedId = "toolu_intact_both";
  const target = "/repo/src/intact.ts";
  const intactInline = assistantLine(
    "sub-u1",
    "req_sub_1",
    "msg_sub_1",
    [editBlock(sharedId, target)],
    { isSidechain: true, agentId: "lane" }
  );
  const intactSidecar = assistantLine(
    "sub-u2",
    "req_sub_2",
    "msg_sub_2",
    [editBlock(sharedId, target)],
    { isSidechain: true, agentId: "lane" }
  );

  const filePath = writeClaudeTranscript(
    "sess-intact-inline-claim",
    [...DELEGATING_ONLY_PARENT, intactInline],
    { subagents: { lane: [intactSidecar] } }
  );

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);
  assert.deepEqual(parsed.diffStats, ONE_EDIT_DIFF_STATS);
});

test("ISS-5426: a resume/compaction-replayed sidecar line contributes its edit once", async () => {
  const replayedLine = assistantLine(
    "sub-replayed-uuid",
    "req_sub",
    "msg_sub",
    [editBlock("toolu_replayed", "/repo/src/replayed.ts")],
    { isSidechain: true, agentId: "lane" }
  );

  const filePath = writeClaudeTranscript(
    "sess-replayed-sidecar-line",
    DELEGATING_ONLY_PARENT,
    { subagents: { lane: [replayedLine, replayedLine] } }
  );

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);
  assert.deepEqual(parsed.diffStats, ONE_EDIT_DIFF_STATS);
});

test("ISS-5426: two DISTINCT sidecar lines are both counted, uuid dedup notwithstanding", async () => {
  const filePath = writeClaudeTranscript(
    "sess-distinct-sidecar-lines",
    DELEGATING_ONLY_PARENT,
    {
      subagents: {
        lane: [
          assistantLine(
            "sub-u1",
            "req_sub_1",
            "msg_sub_1",
            [editBlock("toolu_first", "/repo/src/first.ts")],
            { isSidechain: true, agentId: "lane" }
          ),
          assistantLine(
            "sub-u2",
            "req_sub_2",
            "msg_sub_2",
            [editBlock("toolu_second", "/repo/src/second.ts")],
            { isSidechain: true, agentId: "lane" }
          ),
        ],
      },
    }
  );

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);
  assert.deepEqual(parsed.diffStats, {
    filesChanged: 2,
    linesAdded: 4,
    linesRemoved: 2,
  });
  assert.equal(parsed.tokensByModel[MODEL]?.output, 150);
});
