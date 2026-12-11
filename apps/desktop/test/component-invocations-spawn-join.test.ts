import assert from "node:assert/strict";
import { AgentComponentInvocationKind } from "@repo/api/src/types/agent-component-invocation";
import { describe, test } from "vitest";
import { deriveAgentComponentInvocationCandidates } from "../src/main/database/component-invocations.js";
import { makeSession } from "./normalized-session-test-utils.js";

const NOW = "2026-07-31T17:00:00.000Z";
const MAIN_AGENT = "main-agent";
const FIRST_TOOL_USE = "toolu_first";
const SECOND_TOOL_USE = "toolu_second";

function delegationToolUse(id: string, timestamp: string) {
  return {
    id,
    providerToolUseId: id,
    name: "Agent",
    timestamp,
    input: { subagent_type: "code-reviewer", prompt: `kickoff for ${id}` },
  };
}

function crossedSession(options: { withSpawnMetadata: boolean }) {
  const metadataFor = (toolUseId: string) =>
    options.withSpawnMetadata
      ? { metadata: { spawnedByToolUseId: toolUseId } }
      : {};
  return makeSession({
    sessionId: "spawn-join-session",
    startedAt: NOW,
    toolUses: [
      delegationToolUse(FIRST_TOOL_USE, "2026-07-31T17:00:01.000Z"),
      delegationToolUse(SECOND_TOOL_USE, "2026-07-31T17:00:02.000Z"),
    ],
    subagents: [
      {
        id: "agent-second",
        name: "Claude subagent second",
        nativeSubagentId: "agent-second",
        type: "code-reviewer",
        startedAt: NOW,
        ...metadataFor(SECOND_TOOL_USE),
      },
      {
        id: "agent-first",
        name: "Claude subagent first",
        nativeSubagentId: "agent-first",
        type: "code-reviewer",
        startedAt: NOW,
        ...metadataFor(FIRST_TOOL_USE),
      },
    ],
  });
}

function subagentPairs(
  session: ReturnType<typeof makeSession>
): Array<{ providerToolUseId: string | null; externalInvocationId: string }> {
  return deriveAgentComponentInvocationCandidates(session, MAIN_AGENT, NOW)
    .filter(
      (candidate) =>
        candidate.componentKind === AgentComponentInvocationKind.Subagent
    )
    .map((candidate) => ({
      providerToolUseId: candidate.providerToolUseId,
      externalInvocationId: candidate.externalInvocationId,
    }));
}

describe("matchSpawnedSubagent exact spawn join (ISS-4592)", () => {
  test("pairs each delegation with the subagent it actually spawned", () => {
    assert.deepEqual(
      subagentPairs(crossedSession({ withSpawnMetadata: true })),
      [
        {
          providerToolUseId: FIRST_TOOL_USE,
          externalInvocationId: "subagent:agent-first",
        },
        {
          providerToolUseId: SECOND_TOOL_USE,
          externalInvocationId: "subagent:agent-second",
        },
      ]
    );
  });

  test("without the spawn id, order decides — which is the ambiguity being fixed", () => {
    assert.deepEqual(
      subagentPairs(crossedSession({ withSpawnMetadata: false })),
      [
        {
          providerToolUseId: FIRST_TOOL_USE,
          externalInvocationId: "subagent:agent-second",
        },
        {
          providerToolUseId: SECOND_TOOL_USE,
          externalInvocationId: "subagent:agent-first",
        },
      ]
    );
  });

  test("subagent ids that sanitize to the same agent-id segment keep their own exact claims", () => {
    const session = makeSession({
      sessionId: "spawn-join-collision",
      startedAt: NOW,
      toolUses: [
        delegationToolUse(FIRST_TOOL_USE, "2026-07-31T17:00:01.000Z"),
        delegationToolUse(SECOND_TOOL_USE, "2026-07-31T17:00:02.000Z"),
      ],
      subagents: [
        {
          id: "agent child",
          name: "Claude subagent first",
          nativeSubagentId: "agent child",
          type: "code-reviewer",
          startedAt: NOW,
          metadata: { spawnedByToolUseId: FIRST_TOOL_USE },
        },
        {
          id: "agent+child",
          name: "Claude subagent second",
          nativeSubagentId: "agent+child",
          type: "code-reviewer",
          startedAt: NOW,
          metadata: { spawnedByToolUseId: SECOND_TOOL_USE },
        },
      ],
    });

    assert.deepEqual(subagentPairs(session), [
      {
        providerToolUseId: FIRST_TOOL_USE,
        externalInvocationId: "subagent:agent child",
      },
      {
        providerToolUseId: SECOND_TOOL_USE,
        externalInvocationId: "subagent:agent+child",
      },
    ]);
  });

  test("a claim against providerToolUseId pairs exactly even when it differs from the transcript id", () => {
    const session = makeSession({
      sessionId: "spawn-join-provider-key",
      startedAt: NOW,
      toolUses: [
        {
          id: "call_x1",
          providerToolUseId: "toolu_prov_1",
          name: "Agent",
          timestamp: "2026-07-31T17:00:01.000Z",
          input: { subagent_type: "code-reviewer", prompt: "first" },
        },
        {
          id: "call_x2",
          providerToolUseId: "toolu_prov_2",
          name: "Agent",
          timestamp: "2026-07-31T17:00:02.000Z",
          input: { subagent_type: "code-reviewer", prompt: "second" },
        },
      ],
      subagents: [
        {
          id: "agent-claimed",
          name: "Claude subagent claimed",
          nativeSubagentId: "agent-claimed",
          type: "code-reviewer",
          startedAt: "2026-07-31T17:00:02.000Z",
          metadata: { spawnedByToolUseId: "toolu_prov_2" },
        },
      ],
    });

    assert.deepEqual(subagentPairs(session), [
      {
        providerToolUseId: "toolu_prov_1",
        externalInvocationId: "subagent:toolu_prov_1",
      },
      {
        providerToolUseId: "toolu_prov_2",
        externalInvocationId: "subagent:agent-claimed",
      },
    ]);
  });

  test("a subagent spawned by an unrelated tool use never steals the pairing", () => {
    const session = makeSession({
      sessionId: "spawn-join-stale",
      startedAt: NOW,
      toolUses: [delegationToolUse(FIRST_TOOL_USE, "2026-07-31T17:00:01.000Z")],
      subagents: [
        {
          id: "agent-stale",
          name: "Claude subagent stale",
          nativeSubagentId: "agent-stale",
          type: "code-reviewer",
          startedAt: NOW,
          metadata: { spawnedByToolUseId: "toolu_from_another_session" },
        },
      ],
    });

    assert.deepEqual(subagentPairs(session), [
      {
        providerToolUseId: FIRST_TOOL_USE,
        externalInvocationId: "subagent:agent-stale",
      },
    ]);
  });
});
