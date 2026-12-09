import assert from "node:assert/strict";
import { AgentComponentInvocationUsageMeasurement } from "@repo/api/src/types/agent-component-invocation";
import { describe, test } from "vitest";
import { deriveAgentComponentInvocationCandidates } from "../src/main/database/component-invocations.js";
import { makeSession } from "./normalized-session-test-utils.js";

const NOW = "2026-09-23T12:00:00.000Z";
const MAIN_AGENT = "main-agent";
const TS = "2026-09-23T11:00:00.000Z";

const TOOL_RESULT_PREFIX = "t".repeat(8);
const MCP_RESULT_PREFIX = "m".repeat(8);
const ORCHESTRATION_RESULT_PREFIX = "o".repeat(8);
const SUBAGENT_RETURN_PREFIX = "g".repeat(8);
const SKILL_BODY = "s".repeat(160);
const COMMAND_BODY = "c".repeat(200);
const HOOK_STDOUT_TOKENS = 70;

function snapshot(kind: string, normalizedName: string, content: string) {
  return { kind, normalizedName, content } as never;
}

function sevenKindSession() {
  return makeSession({
    sessionId: "footprint-session",
    messages: [{ role: "human", timestamp: TS, text: "hello" }],
    toolUses: [
      {
        name: "Read",
        normalizedName: "Read",
        kind: "builtin",
        timestamp: TS,
        id: "toolu_read",
        outputFootprintTokens: 10,
        output: TOOL_RESULT_PREFIX,
      },
      {
        name: "mcp__server__call",
        normalizedName: "mcp__server__call",
        kind: "mcp",
        mcpServer: "server",
        timestamp: TS,
        id: "toolu_mcp",
        outputFootprintTokens: 20,
        output: MCP_RESULT_PREFIX,
      },
      {
        name: "TodoWrite",
        normalizedName: "TodoWrite",
        kind: "harness",
        timestamp: TS,
        id: "toolu_orch",
        outputFootprintTokens: 30,
        output: ORCHESTRATION_RESULT_PREFIX,
      },
      {
        name: "Task",
        normalizedName: "Task",
        kind: "builtin",
        timestamp: TS,
        id: "toolu_task",
        input: { subagent_type: "review-soul" },
        outputFootprintTokens: 60,
        output: SUBAGENT_RETURN_PREFIX,
      },
    ],
    skills: [
      {
        name: "logical-qa",
        normalizedName: "logical-qa",
        timestamp: TS,
        providerToolUseId: "toolu_skill",
        definitionSnapshot: snapshot("skill", "logical-qa", SKILL_BODY),
      },
    ],
    slashCommands: [
      {
        name: "design",
        normalizedName: "design",
        timestamp: TS,
        definitionSnapshot: snapshot("command", "design", COMMAND_BODY),
      },
    ],
    hooks: [
      {
        name: "PreToolUse:Bash",
        event: "PreToolUse",
        command: "node hook.js",
        succeeded: true,
        timestamp: TS,
        stdoutFootprintTokens: HOOK_STDOUT_TOKENS,
      },
    ],
  } as never);
}

function footprintByRow(): Record<string, number | null> {
  const candidates = deriveAgentComponentInvocationCandidates(
    sevenKindSession(),
    MAIN_AGENT,
    NOW
  );
  return Object.fromEntries(
    candidates
      .map(
        (candidate) =>
          [
            `${candidate.componentKind}/${candidate.componentKey}`,
            candidate.footprintTokens,
          ] as const
      )
      .sort(([a], [b]) => a.localeCompare(b))
  );
}

function kindsWithFootprint(): string[] {
  return [
    ...new Set(
      deriveAgentComponentInvocationCandidates(
        sevenKindSession(),
        MAIN_AGENT,
        NOW
      )
        .filter((candidate) => candidate.footprintTokens !== null)
        .map((candidate) => candidate.componentKind)
    ),
  ].sort();
}

describe("ISS-10736 footprint capture across all seven invocation kinds", () => {
  test("every kind carries the footprint its declaration names", () => {
    assert.deepEqual(footprintByRow(), {
      "command//design": 50,
      "hook/PreToolUse:Bash node hook.js": 70,
      "mcp/server": 20,
      "orchestration/TodoWrite": 30,
      "skill/logical-qa": 40,
      "subagent/review-soul": 60,
      "tool/Read": 10,
      "tool/Task": null,
    });
  });

  test("no kind is left without a footprint", () => {
    assert.deepEqual(kindsWithFootprint(), [
      "command",
      "hook",
      "mcp",
      "orchestration",
      "skill",
      "subagent",
      "tool",
    ]);
  });

  test("a derived footprint is labelled estimated, never measured", () => {
    const candidates = deriveAgentComponentInvocationCandidates(
      sevenKindSession(),
      MAIN_AGENT,
      NOW
    );
    for (const candidate of candidates) {
      const expected =
        candidate.footprintTokens === null
          ? null
          : AgentComponentInvocationUsageMeasurement.Estimated;
      assert.equal(
        candidate.usageMeasurement,
        expected,
        `${candidate.componentKind} must label its footprint`
      );
    }
  });

  test("a kind whose source text is absent stores NULL, not a zero", () => {
    const candidates = deriveAgentComponentInvocationCandidates(
      makeSession({
        sessionId: "absent-footprint-session",
        messages: [{ role: "human", timestamp: TS, text: "hello" }],
        toolUses: [
          {
            name: "Read",
            normalizedName: "Read",
            kind: "builtin",
            timestamp: TS,
            id: "toolu_no_result",
          },
        ],
        hooks: [
          {
            name: "PreToolUse:Bash",
            event: "PreToolUse",
            command: "node hook.js",
            succeeded: true,
            timestamp: TS,
          },
        ],
      } as never),
      MAIN_AGENT,
      NOW
    );
    assert.ok(candidates.length >= 2);
    for (const candidate of candidates) {
      assert.equal(
        candidate.footprintTokens,
        null,
        `${candidate.componentKind} with no captured source must stay NULL`
      );
      assert.equal(candidate.usageMeasurement, null);
    }
  });

  test("a corrupt pre-counted footprint is refused rather than persisted", () => {
    const candidates = deriveAgentComponentInvocationCandidates(
      makeSession({
        sessionId: "corrupt-footprint-session",
        messages: [{ role: "human", timestamp: TS, text: "hello" }],
        toolUses: [
          {
            name: "Read",
            normalizedName: "Read",
            kind: "builtin",
            timestamp: TS,
            id: "toolu_fractional",
            outputFootprintTokens: 1.5,
          },
          {
            name: "Grep",
            normalizedName: "Grep",
            kind: "builtin",
            timestamp: TS,
            id: "toolu_negative",
            outputFootprintTokens: -1,
          },
          {
            name: "Glob",
            normalizedName: "Glob",
            kind: "builtin",
            timestamp: TS,
            id: "toolu_huge",
            outputFootprintTokens: Number.MAX_SAFE_INTEGER + 2,
          },
        ],
      } as never),
      MAIN_AGENT,
      NOW
    );
    assert.equal(candidates.length, 3);
    for (const candidate of candidates) {
      assert.equal(candidate.footprintTokens, null);
    }
  });
});
