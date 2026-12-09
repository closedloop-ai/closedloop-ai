import assert from "node:assert/strict";
import {
  DIFF_STATS_TOOL_HANDLERS,
  DIFF_STATS_TOOL_NAMES,
} from "@repo/lib/harness/claude/diff-stats-tool-handlers";
import { test } from "vitest";
import { parseSessionFile as parseClaudeFile } from "../src/main/collectors/claude/claude-parser.js";
import {
  foldSidecarDiffStats,
  ownDiffFilePaths,
} from "../src/main/collectors/claude/sidecar-diff-stats.js";
import { writeClaudeTranscript } from "./normalized-session-test-utils.js";
import {
  assistantLine,
  DELEGATING_ONLY_PARENT,
  editBlock,
  MODEL,
  OPENING_USER_LINE,
  OUTPUT_TOKENS_PER_TURN,
  parentTurn,
} from "./sidecar-diff-stats-fixtures.js";

test("ISS-5402: a session whose every edit happened in a sub-agent reports that sub-agent's lines, not zero", async () => {
  const filePath = writeClaudeTranscript(
    "sess-all-delegated",
    DELEGATING_ONLY_PARENT,
    {
      subagents: {
        lane: [
          assistantLine(
            "sub-u1",
            "req_sub",
            "msg_sub",
            [editBlock("toolu_sub_1", "/repo/src/only-subagent-touched.ts")],
            { isSidechain: true }
          ),
        ],
      },
    }
  );

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);

  assert.equal(parsed.tokenSeries.length, 2);
  assert.equal(parsed.tokensByModel[MODEL]?.output, OUTPUT_TOKENS_PER_TURN * 2);

  assert.deepEqual(parsed.diffStats, {
    filesChanged: 1,
    linesAdded: 2,
    linesRemoved: 1,
  });
});

test("ISS-5402: LOC/$ symmetry — a fully delegated session never pairs a finite cost with an absent LOC", async () => {
  const filePath = writeClaudeTranscript(
    "sess-symmetry",
    DELEGATING_ONLY_PARENT,
    {
      subagents: {
        one: [
          assistantLine(
            "s1",
            "req_s1",
            "msg_s1",
            [editBlock("toolu_a", "/repo/a.ts")],
            { isSidechain: true }
          ),
        ],
        two: [
          assistantLine(
            "s2",
            "req_s2",
            "msg_s2",
            [editBlock("toolu_b", "/repo/b.ts")],
            { isSidechain: true }
          ),
        ],
      },
    }
  );

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);

  assert.equal(parsed.tokenSeries.length, 3);
  assert.equal(parsed.tokensByModel[MODEL]?.output, OUTPUT_TOKENS_PER_TURN * 3);
  assert.notEqual(
    parsed.diffStats,
    null,
    "a session that contributed cost from sidecars must not report an absent LOC"
  );
  assert.deepEqual(parsed.diffStats, {
    filesChanged: 2,
    linesAdded: 4,
    linesRemoved: 2,
  });
});

test("ISS-5402: a file both the parent and a sub-agent edited counts once", async () => {
  const sharedPath = "/repo/src/shared.ts";
  const filePath = writeClaudeTranscript(
    "sess-shared-file",
    [OPENING_USER_LINE, parentTurn([editBlock("toolu_parent", sharedPath)])],
    {
      subagents: {
        lane: [
          assistantLine(
            "s1",
            "req_s1",
            "msg_s1",
            [editBlock("toolu_sub", sharedPath)],
            { isSidechain: true }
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

test("ISS-5402: a genuine zero still reads as no diffStats, never a fabricated 0", async () => {
  const filePath = writeClaudeTranscript(
    "sess-no-edits",
    [OPENING_USER_LINE, parentTurn([{ type: "text", text: "no edits" }])],
    {
      subagents: {
        lane: [
          assistantLine(
            "s1",
            "req_s1",
            "msg_s1",
            [
              {
                type: "tool_use",
                id: "toolu_read",
                name: "Read",
                input: { file_path: "/repo/src/untouched.ts" },
              },
            ],
            { isSidechain: true }
          ),
        ],
      },
    }
  );

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);
  assert.deepEqual(
    parsed.subagents?.map((s) => s.toolUses?.map((t) => t.name)),
    [["Read"]]
  );
  assert.equal(parsed.tokenSeries.length, 2);
  assert.equal(parsed.tokensByModel[MODEL]?.output, OUTPUT_TOKENS_PER_TURN * 2);
  assert.equal(parsed.diffStats, null);
});

test("ISS-5402: a sub-agent's overwriting Write diffs against its own prior Read", async () => {
  const target = "/repo/src/rewritten.ts";
  const filePath = writeClaudeTranscript(
    "sess-subagent-overwrite",
    DELEGATING_ONLY_PARENT,
    {
      subagents: {
        lane: [
          assistantLine(
            "s1",
            "req_s1",
            "msg_s1",
            [
              {
                type: "tool_use",
                id: "toolu_read",
                name: "Read",
                input: { file_path: target },
              },
            ],
            { isSidechain: true }
          ),
          {
            type: "user",
            timestamp: "2026-08-06T10:00:06.000Z",
            isSidechain: true,
            message: {
              content: [
                {
                  type: "tool_result",
                  tool_use_id: "toolu_read",
                  content: [{ type: "text", text: "1\told one\n2\told two" }],
                },
              ],
            },
          },
          assistantLine(
            "s2",
            "req_s2",
            "msg_s2",
            [
              {
                type: "tool_use",
                id: "toolu_write",
                name: "Write",
                input: { file_path: target, content: "new one" },
              },
            ],
            { isSidechain: true }
          ),
        ],
      },
    }
  );

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);
  assert.deepEqual(parsed.diffStats, {
    filesChanged: 1,
    linesAdded: 1,
    linesRemoved: 2,
  });
});

test("ISS-5402: a sub-agent Write carrying no string content books no line at all", async () => {
  const filePath = writeClaudeTranscript(
    "sess-malformed-write",
    DELEGATING_ONLY_PARENT,
    {
      subagents: {
        lane: [
          assistantLine(
            "s1",
            "req_s1",
            "msg_s1",
            [
              {
                type: "tool_use",
                id: "toolu_bad_write",
                name: "Write",
                input: { file_path: "/repo/src/corrupt.ts", content: null },
              },
            ],
            { isSidechain: true }
          ),
        ],
      },
    }
  );

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);
  assert.deepEqual(
    parsed.subagents?.map((s) => s.toolUses?.map((t) => t.name)),
    [["Write"]]
  );
  assert.equal(parsed.tokenSeries.length, 2);
  assert.equal(parsed.tokensByModel[MODEL]?.output, OUTPUT_TOKENS_PER_TURN * 2);
  assert.equal(parsed.diffStats, null);
});

test("ISS-5402: a sub-agent Edit with no edited side claims no changed file", async () => {
  const filePath = writeClaudeTranscript(
    "sess-malformed-edit",
    DELEGATING_ONLY_PARENT,
    {
      subagents: {
        lane: [
          assistantLine(
            "s1",
            "req_s1",
            "msg_s1",
            [
              {
                type: "tool_use",
                id: "toolu_bad_edit",
                name: "Edit",
                input: { file_path: "/repo/src/no-delta.ts" },
              },
              {
                type: "tool_use",
                id: "toolu_bad_multi",
                name: "MultiEdit",
                input: { file_path: "/repo/src/no-edits.ts", edits: [] },
              },
              {
                type: "tool_use",
                id: "toolu_good_multi",
                name: "MultiEdit",
                input: {
                  file_path: "/repo/src/real.ts",
                  edits: [{ old_string: "alpha", new_string: "beta\ngamma" }],
                },
              },
            ],
            { isSidechain: true }
          ),
        ],
      },
    }
  );

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);
  assert.deepEqual(parsed.diffStats, {
    filesChanged: 1,
    linesAdded: 2,
    linesRemoved: 1,
  });
});

test("ISS-5402: sub-agent lines with no attributable file never persist as 0 files changed", async () => {
  const filePath = writeClaudeTranscript(
    "sess-pathless-lines",
    DELEGATING_ONLY_PARENT,
    {
      subagents: {
        lane: [
          assistantLine(
            "s1",
            "req_s1",
            "msg_s1",
            [
              {
                type: "tool_use",
                id: "toolu_pathless",
                name: "Write",
                input: { file_path: 42, content: "one\ntwo\nthree" },
              },
            ],
            { isSidechain: true }
          ),
        ],
      },
    }
  );

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);
  assert.deepEqual(
    parsed.subagents?.map((s) => s.toolUses?.map((t) => t.name)),
    [["Write"]]
  );
  assert.equal(parsed.tokenSeries.length, 2);
  assert.equal(parsed.tokensByModel[MODEL]?.output, OUTPUT_TOKENS_PER_TURN * 2);
  assert.equal(parsed.diffStats, null);
});

test("ISS-5402: a session with no sidecars is unchanged by the fold", async () => {
  const filePath = writeClaudeTranscript("sess-no-sidecars", [
    OPENING_USER_LINE,
    parentTurn([editBlock("toolu_parent", "/repo/src/parent-only.ts")]),
  ]);

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);
  assert.deepEqual(parsed.diffStats, {
    filesChanged: 1,
    linesAdded: 2,
    linesRemoved: 1,
  });
});

test("ISS-5402: the parent-path tool set is derived from the handler registry, never a hand copy", () => {
  assert.deepEqual(
    [...DIFF_STATS_TOOL_NAMES].sort(),
    DIFF_STATS_TOOL_HANDLERS.map(([toolName]) => toolName).sort()
  );
});

test("ISS-5402: ownDiffFilePaths claims the parent's path for EVERY registered diffStats tool", () => {
  const wellFormedForEveryTool = {
    content: "one line",
    old_string: "before",
    new_string: "after",
    edits: [{ old_string: "before", new_string: "after" }],
  };
  for (const [toolName] of DIFF_STATS_TOOL_HANDLERS) {
    const claimed = ownDiffFilePaths([
      {
        name: toolName,
        input: {
          ...wellFormedForEveryTool,
          file_path: `/repo/src/${toolName}.ts`,
        },
      },
    ]);
    assert.deepEqual(
      [...claimed],
      [`/repo/src/${toolName}.ts`],
      `${toolName} is a registered diffStats handler, so the parent's path from it must join the union`
    );
  }
});

test("ISS-6761: a malformed parent payload claims no path, so a sidecar's edit of it still counts", () => {
  for (const [toolName] of DIFF_STATS_TOOL_HANDLERS) {
    const contestedPath = `/repo/src/${toolName}.ts`;
    const ownPaths = ownDiffFilePaths([
      { name: toolName, input: { file_path: contestedPath } },
    ]);
    assert.equal(
      ownPaths.size,
      0,
      `${toolName} carrying no usable payload was never counted by the parent, so it must not claim the path`
    );
    assert.deepEqual(
      foldSidecarDiffStats(null, ownPaths, [
        {
          linesAdded: 3,
          linesRemoved: 1,
          filePaths: new Set([contestedPath]),
        },
      ]),
      { filesChanged: 1, linesAdded: 3, linesRemoved: 1 },
      `${toolName}: the sidecar's real edit must not be subtracted by a path the parent never counted`
    );
  }
});

test("ISS-5402: a tool outside the diffStats registry claims no parent path", () => {
  assert.equal(
    ownDiffFilePaths([
      { name: "Read", input: { file_path: "/repo/src/read-only.ts" } },
    ]).size,
    0
  );
});

test("ISS-5402: a sidecar block with no readable tool identity books nothing and does not abort the pass", async () => {
  const filePath = writeClaudeTranscript(
    "sess-unreadable-blocks",
    DELEGATING_ONLY_PARENT,
    {
      subagents: {
        lane: [
          assistantLine(
            "s1",
            "req_s1",
            "msg_s1",
            [
              {
                type: "tool_use",
                id: "toolu_nameless",
                name: 7,
                input: { file_path: "/repo/src/nameless.ts", content: "x" },
              },
              { type: "tool_use", id: "toolu_no_input", name: "Write" },
              editBlock("toolu_real", "/repo/src/real.ts"),
            ],
            { isSidechain: true }
          ),
        ],
      },
    }
  );

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);
  assert.deepEqual(
    parsed.diffStats,
    { filesChanged: 1, linesAdded: 2, linesRemoved: 1 },
    "only the readable edit is attributed — neither malformed block adds a file or a line"
  );
});

test("ISS-5402: a Read whose result body cannot be recovered leaves no baseline, so the Write reads as a fresh file", async () => {
  const lane = (target: string, resultContent: unknown) => [
    assistantLine(
      "r1",
      "req_r1",
      "msg_r1",
      [
        {
          type: "tool_use",
          id: `toolu_read_${target}`,
          name: "Read",
          input: { file_path: target },
        },
      ],
      { isSidechain: true }
    ),
    {
      type: "user",
      timestamp: "2026-08-06T10:00:06.000Z",
      isSidechain: true,
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: `toolu_read_${target}`,
            content: resultContent,
          },
        ],
      },
    },
    assistantLine(
      "r2",
      "req_r2",
      "msg_r2",
      [
        {
          type: "tool_use",
          id: `toolu_write_${target}`,
          name: "Write",
          input: { file_path: target, content: "new one" },
        },
      ],
      { isSidechain: true }
    ),
  ];

  const filePath = writeClaudeTranscript(
    "sess-unreadable-read-result",
    DELEGATING_ONLY_PARENT,
    {
      subagents: {
        scalar: lane("/repo/src/scalar-result.ts", 42),
        imageonly: lane("/repo/src/image-result.ts", [
          { type: "image", source: { type: "base64", data: "AA==" } },
        ]),
      },
    }
  );

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);
  assert.deepEqual(parsed.diffStats, {
    filesChanged: 2,
    linesAdded: 2,
    linesRemoved: 0,
  });
});
